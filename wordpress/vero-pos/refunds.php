<?php
namespace VeroStore;
defined('ABSPATH') || exit;

// Use Woo's authenticated REST namespace. Customer requests and order metadata
// updates cannot create a financial record.
add_action('rest_api_init', static function(){
    register_rest_route('wc/v3', '/orders/(?P<order_id>[1-9]\d*)/vero-refunds/(?P<return_number>[1-9]\d*)', [
        'methods' => 'POST',
        'permission_callback' => static function($request){
            $id = (int)$request->get_url_params()['order_id'];
            return function_exists('wc_rest_check_post_permissions')
                && wc_rest_check_post_permissions('shop_order', 'edit', $id)
                && wc_rest_check_post_permissions('shop_order_refund', 'create');
        },
        'callback' => __NAMESPACE__.'\\record_pos_refund',
    ]);
});

function refund_error($message, $status=409){
    return new \WP_Error('vero_refund', $message, ['status'=>$status]);
}

function record_pos_refund($request){
    global $wpdb;
    $route = $request->get_url_params();
    $id = (int)$route['order_id'];
    $number = (int)$route['return_number'];
    $body = $request->get_json_params();
    $amount = $body['amount_cents'] ?? 0;
    if(!is_int($amount) || $amount<=0 || ($body['currency']??'')!=='EGP' || empty($body['items']) || !is_array($body['items'])){
        return refund_error('راجع مبلغ الاسترداد والعملة والقطع.', 400);
    }
    $quantities = [];
    foreach($body['items'] as $line){
        $sku = $line['sku'] ?? '';
        $qty = $line['quantity'] ?? 0;
        if(!is_string($sku) || trim($sku)==='' || !is_int($qty) || $qty<1){
            return refund_error('بيانات القطع المرتجعة غير صالحة.', 400);
        }
        $quantities[$sku] = ($quantities[$sku]??0) + $qty;
    }
    ksort($quantities);
    // Serialize all return numbers for the same order, including across PHP workers.
    // MySQL releases the lock if this connection dies.
    $lock = 'vero_refund_'.md5(DB_NAME.':'.$wpdb->prefix.':'.$id);
    if((int)$wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s, 5)', $lock))!==1){
        return refund_error('الاسترداد قيد المراجعة، أعد المحاولة.', 503);
    }
    try {
        $order = wc_get_order($id);
        if(!$order instanceof \WC_Order || $order->get_type()!=='shop_order')return refund_error('الطلب غير موجود.', 404);
        if($order->get_currency()!=='EGP')return refund_error('عملة الطلب مختلفة.');
        $order->read_meta_data(true);
        return sync_pos_refund($order, $number, $amount, $quantities);
    } finally {
        $wpdb->get_var($wpdb->prepare('SELECT RELEASE_LOCK(%s)', $lock));
    }
}

function sync_pos_refund($order, $number, $amount, $quantities){
    $id = $order->get_id();
    $key = '_vero_wc_refund_'.$number;
    $signature = hash('sha256', wp_json_encode([$amount, $quantities]));
    $saved = $order->get_meta($key);
    $reason = "رد قيمة المرتجع رقم {$number} من الكاشير [VERO-{$id}-{$number}]";
    $refund = null;
    $manual = false;
    // The reason is persisted with the refund itself. Recover after interruption
    // between Woo saving the refund and this plugin saving the parent link.
    foreach(wc_get_orders(['type'=>'shop_order_refund','parent'=>$id,'limit'=>-1]) as $candidate){
        if($candidate->get_id()===($saved['id']??0) || $candidate->get_reason()===$reason){
            if($refund || (int)round($candidate->get_amount()*100)!==$amount ||
               ($saved && ($saved['signature']??'')!==$signature)){
                return refund_error('الاسترداد المسجل مختلف عن بيانات الكاشير. راجع الطلب.');
            }
            $refund = $candidate;
        } elseif(!$candidate->get_meta('_vero_pos_return')){
            $manual = true;
        }
    }
    if(!$refund){
        if($saved || $manual)return refund_error('يوجد استرداد سابق يحتاج مطابقة يدوية قبل التسجيل.');
        if($amount > (int)round($order->get_remaining_refund_amount()*100))return refund_error('المبلغ أكبر من الرصيد المتبقي.');
        $items = refund_lines($order, $quantities, $amount);
        if(is_wp_error($items))return $items;

        // Preserve the POS parcel status even when shipping was free.
        $keep_status = static fn($status,$parent) => (int)$parent===$id ? false : $status;
        add_filter('woocommerce_order_fully_refunded_status',$keep_status,100,2);
        try {
            $refund = wc_create_refund([
                'order_id'=>$id, 'reason'=>$reason, 'amount'=>$amount/100,
                'line_items'=>$items, 'refund_payment'=>false, 'restock_items'=>false,
            ]);
        } finally {
            remove_filter('woocommerce_order_fully_refunded_status',$keep_status,100);
        }
        if(is_wp_error($refund))return refund_error($refund->get_error_message(), 500);
    }
    if(!$saved){
        $refund->update_meta_data('_vero_pos_return', $number);
        $refund->save_meta_data();
        $order->update_meta_data($key, ['id'=>$refund->get_id(),'signature'=>$signature]);
        $order->save_meta_data();
    }
    return ['refund_id'=>$refund->get_id(),'return_number'=>$number,'amount_cents'=>$amount];
}

// Match only product lines. Allocate a partial refund proportionally in piastres.
function refund_lines($order, $quantities, $amount){
    $matching = [];
    foreach($order->get_items() as $id=>$line){
        $product = $line->get_product();
        if(!$product)continue;
        $sku = $product->get_sku();
        if(!isset($quantities[$sku]))continue;
        if(isset($matching[$sku]))return refund_error('كود القطعة مكرر في الطلب. راجع البنود.');
        $matching[$sku] = $line;
    }
    $lines = [];
    $value = 0;
    foreach($quantities as $sku=>$qty){
        $line = $matching[$sku] ?? null;
        if(!$line)return refund_error('كود القطعة لا يطابق بنود الطلب.');
        $id = $line->get_id();
        $count = $line->get_quantity();
        if($qty > $count + $order->get_qty_refunded_for_item($id))return refund_error('الكمية أكبر من المتاح للاسترداد.');
        $subtotal = (int)round($line->get_total()*100);
        $available = $subtotal - (int)round($order->get_total_refunded_for_item($id)*100);
        // The POS allocates indivisible piastres to the first units in a line.
        $already = abs((int)$order->get_qty_refunded_for_item($id));
        $extra = min($qty, max(0, $subtotal % $count - $already));
        $share = min($available, intdiv($subtotal,$count)*$qty + $extra);
        if($share<0)return refund_error('راجع الاستردادات السابقة للصنف.');
        $lines[$id] = ['qty'=>$qty, 'refund_total'=>$share, 'refund_tax'=>[]];
        $value += $share;
    }
    if($amount>$value)return refund_error('مبلغ الرد يتجاوز قيمة القطع بدون الشحن.');
    $remaining = $amount;
    foreach($lines as $id=>$line){
        $share = $line['refund_total'];
        $allocated = $value ? (int)round($remaining*$share/$value) : 0;
        $lines[$id]['refund_total'] = $allocated/100;
        $value -= $share;
        $remaining -= $allocated;
    }
    return $lines;
}
