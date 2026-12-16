<?php
namespace VeroStore;
defined('ABSPATH') || exit;
// This order was already created in the POS. Don't echo it back as a fresh order
// before the REST response has linked its Woo number to the POS record.
add_filter('woocommerce_webhook_should_deliver',static function($deliver,$webhook,$arg){
    if(!$deliver || !in_array($webhook->get_topic(),['order.created','order.updated'],true) ||
        !defined('VERO_API_URL') || $webhook->get_delivery_url()!==VERO_API_URL.'/api/public/webhooks/woocommerce')return $deliver;
    $order=is_numeric($arg)?wc_get_order($arg):$arg;
    return $order instanceof \WC_Order && $order->get_meta('_vero_exchange_key') && $order->get_status()==='processing' ? false : $deliver;
},10,3);
add_action('rest_api_init',static function(){
    register_rest_route('wc/v3','/orders/(?P<order_id>[1-9]\d*)/vero-exchanges/(?P<number>[1-9]\d*)',[
        'methods'=>'POST',
        'permission_callback'=>static fn($r)=>function_exists('wc_rest_check_post_permissions') &&
            wc_rest_check_post_permissions('shop_order','create') &&
            wc_rest_check_post_permissions('shop_order','edit',(int)$r->get_url_params()['order_id']),
        'callback'=>__NAMESPACE__.'\\exchange_child',
    ]);
});
function exchange_child($request){
    global $wpdb;
    $route=$request->get_url_params();
    $parent=(int)$route['order_id']; $number=(int)$route['number'];
    $key=$parent.'-'.$number;
    $lock='vero_swap_'.md5($wpdb->prefix.DB_NAME.$key);
    if((int)$wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s,5)',$lock))!==1)return refund_error('حاول مرة أخرى.',503);
    try{
        $original=wc_get_order($parent);
        if(!$original || $original->get_created_via()!=='vero' || !$original->get_customer_id())return refund_error('راجع طلب الاستبدال.');
        $body=$request->get_json_params();
        $price=$body['price']??-1;$credit=$body['credit']??-1;$fee=$body['shippingFee']??-1;
        if(!is_numeric($price)||!is_numeric($credit)||!is_numeric($fee)||$credit<0||$credit>$price||$fee<0)return refund_error('راجع المبلغ.');
        $signature=hash('sha256',wp_json_encode([$body['sku']??'',$price,$credit,$fee]));
        $found=wc_get_orders(['type'=>'shop_order','limit'=>1,'meta_query'=>[['key'=>'_vero_exchange_key','value'=>$key]]]);
        $child=$found[0]??null;
        if($child && $child->get_meta('_vero_exchange_signature')!==$signature)return refund_error('بيانات البديل مختلفة.');
        if(!$child){
            $product=wc_get_product(wc_get_product_id_by_sku($body['sku']??''));
            if(!$product)return refund_error('كود البديل غير موجود.');
            $child=new \WC_Order();
            $child->set_created_via('vero');
            $child->set_currency($original->get_currency());
            $child->set_customer_id($original->get_customer_id());
            foreach(['shipping','billing'] as $type)$child->set_address($original->get_address($type),$type);
            $child->set_payment_method('cod');
            $child->set_payment_method_title('الدفع عند الاستلام');
            $child->update_meta_data('_vero_exchange_key',$key);
            $child->update_meta_data('_vero_exchange_signature',$signature);
            $child->update_meta_data('_vero_original',$parent);
            $child->update_meta_data('_vero_credit',$credit);
            $line=new \WC_Order_Item_Product();
            $line->set_product($product);$line->set_quantity(1);
            $line->set_subtotal($price);$line->set_total($price-$credit);
            $child->add_item($line);
            $shipping=new \WC_Order_Item_Shipping();
            $shipping->set_method_id('vero_pos');$shipping->set_method_title('توصيل البديل');$shipping->set_total($fee);
            $child->add_item($shipping);
            // Stock was already moved by the POS and is synced as an absolute balance.
            $child->set_status('processing');
            $skip=static fn($allow,$order)=>$order->get_meta('_vero_exchange_key')===$key?false:$allow;
            add_filter('woocommerce_can_reduce_order_stock',$skip,100,2);
            try{$child->calculate_totals(false);$child->save();}
            finally{remove_filter('woocommerce_can_reduce_order_stock',$skip,100);}
        }
        if(!$original->get_meta('_vero_child_'.$number)){
            $original->update_meta_data('_vero_child_'.$number,$child->get_id());
            $original->save_meta_data();
            $original->add_order_note('استبدال رقم '.$number.' · تم إنشاء طلب بديل رقم '.$child->get_id());
        }
        return ['number'=>$child->get_id(),'total'=>(float)$child->get_total()];
    }finally{$wpdb->get_var($wpdb->prepare('SELECT RELEASE_LOCK(%s)',$lock));}
}
