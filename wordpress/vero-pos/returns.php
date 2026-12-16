<?php
namespace VeroStore;
defined('ABSPATH') || exit;

// A request for review is separate from receipt of the parcel and any monetary refund.
const RETURN_LABELS = [
    'PENDING'=>'قيد المراجعة · بانتظار الاستلام',
    'RECEIVED'=>'تم استلام القطع',
    'REJECTED'=>'مرفوض',
];
function order_returns($order){
    $rows=$order->get_meta('_vero_returns');
    if(!is_array($rows))return [];
    return array_filter($rows,static fn($row)=>is_array($row)&&!empty($row['number'])&&isset(RETURN_LABELS[$row['status']??'']));
}

add_action('woocommerce_rest_insert_shop_order_object',static function($order,$request){
    if(!in_array('_vero_returns',array_column((array)$request->get_param('meta_data'),'key'),true))return;
    foreach(order_returns($order) as $row){
        $number=absint($row['number']);
        $status=$row['status'];
        // Receipt and refund can arrive on different updates. Never invoke a payment gateway here.
        $refund=round((float)($row['refund']??0),2);
        $refund_mark='_vero_return_refund_'.$number;
        if($status==='RECEIVED' && $refund>0 && $refund<=(float)($row['value']??0) && !$order->get_meta($refund_mark)){
            $amount=number_format($refund, floor($refund)===$refund ? 0 : 2, '.', ',');
            $order->add_order_note("تم تسجيل رد مبلغ {$amount} ".$order->get_currency()." في الكاشير للمرتجع رقم {$number} بدون الشحن.");
            if(wa_mode()==='preview' && wa_recipient($order) && $order->get_currency()==='EGP'){
                $id=$order->get_id();
                $order->add_order_note("محاكاة واتساب محلية، لم تُرسل رسالة. تم تسجيل رد مبلغ {$amount} جنيه للمرتجع رقم {$number} على طلبك رقم {$id} من VERO. المبلغ لا يشمل الشحن. تقدر تراجع التفاصيل من «طلباتي» على الموقع.");
            }
            $order->update_meta_data($refund_mark,$refund);
        }
        $mark='_vero_return_event_'.$number.'_'.$status;
        if($order->get_meta($mark))continue;
        $items=sanitize_text_field($row['items']??'');
        $reason=sanitize_text_field($row['reason']??'');
        $label=RETURN_LABELS[$status];
        if(!empty($row['replacement'])){
            $choice=$row['replacement'];
            $items.=' · طلب استبدال إلى '.sanitize_text_field($choice['color'].' / '.$choice['size']);
        }
        $type=empty($row['replacement'])?'إرجاع':'استبدال';
        $order->add_order_note("طلب {$type} رقم {$number} من الموقع · {$label}. {$items}. السبب المدخل من العميل — {$reason}");
        if(wa_mode()==='preview' && wa_recipient($order) && $status==='PENDING'){
            $id=$order->get_id();
            $kind=empty($row['replacement'])?'الإرجاع':'الاستبدال';
            $order->add_order_note("محاكاة واتساب محلية، لم تُرسل رسالة. وصلنا طلب {$kind} رقم {$number} للطلب رقم {$id} من VERO. طلب {$kind} قيد المراجعة. تقدر تتابع حالته من «طلباتي» على الموقع.");
        }
        $order->update_meta_data($mark,1);
    }
    $order->save_meta_data();
},20,2);

add_action('woocommerce_admin_order_data_after_order_details',static function($order){
    foreach(order_returns($order) as $row){
        $number=absint($row['number']);
        echo '<div style="clear:both;padding:12px;background:#f6f7f7;border-inline-start:4px solid #977023;margin-block:12px">';
        $swap=$row['replacement']??null;
        echo '<strong>'.($swap?'طلب استبدال':'طلب إرجاع').' رقم '.esc_html($number).'</strong><br>'.esc_html(RETURN_LABELS[$row['status']]);
        echo '<p>'.esc_html($row['items']??'').'</p><p>سبب الإرجاع — '.esc_html($row['reason']??'').'</p>';
        if($swap){
            echo '<p>البديل المطلوب · '.esc_html($swap['color'].' / '.$swap['size'].' · '.$swap['sku']).'</p>';
            $child=absint($order->get_meta('_vero_child_'.$number));
            if($child && wc_get_order($child))echo '<p><a href="'.esc_url(wc_get_order($child)->get_edit_order_url()).'">طلب البديل رقم '.$child.'</a></p>';
        }
        if($row['status']==='RECEIVED' && (float)($row['refund']??0)>0){
            echo '<strong style="color:#235942">تم تسجيل رد '.wp_kses_post(wc_price((float)$row['refund'],['currency'=>$order->get_currency()])).' في الكاشير</strong><br><small>قيمة القطع بدون الشحن</small>';
            $linked=$order->get_meta('_vero_wc_refund_'.$number);
            echo '<br><strong>'.(!empty($linked['id'])?'استرداد WooCommerce رقم '.absint($linked['id']):'في انتظار تأكيد الاسترداد من WooCommerce').'</strong>';
        }
        if($row['status']==='PENDING')echo '<small>قيمة القطع المطلوبة '.wp_kses_post(wc_price((float)$row['value'],['currency'=>$order->get_currency()])).'. الطلب بانتظار قرار موظف الكاشير.</small>';
        echo '</div>';
    }
});
add_action('manage_woocommerce_page_wc-orders_custom_column',static function($column,$order){
    if($column!=='order_status'||!is_a($order,'WC_Order'))return;
    foreach(order_returns($order) as $row){
        if($row['status']==='PENDING')echo '<div style="color:#815500;margin-top:6px">طلب '.(empty($row['replacement'])?'إرجاع':'استبدال').' رقم '.absint($row['number']).' قيد المراجعة</div>';
    }
},20,2);
