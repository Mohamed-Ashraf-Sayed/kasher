<?php
namespace VeroStore;
defined('ABSPATH') || exit;

// Never accept a customer identity or an order ID from checkout fields.
function store_subject(){
    return hash_hmac('sha256','vero:'.get_current_blog_id().':'.buyer_id(),wp_salt('auth'));
}
function store_cart($body){
    $cart=['items'=>$body['items']??[],'coupon'=>sanitize_text_field($body['coupon']??''),'points'=>$body['points']??0];
    if(buyer_id())$cart['subject']=store_subject();
    return $cart;
}
function quote_cart($body){
    $q=pos('store/quote',store_cart($body));
    if(!is_array($q))return $q;
    return new \WP_REST_Response($q,200,['Cache-Control'=>'no-store']);
}

// A draft is never a successful receipt. On an ambiguous timeout, retry the same POS order.
function confirm_reserved_order($order){
    $payload=$order->get_meta('_vero_checkout');
    if(!$payload || (int)$order->get_customer_id()!==buyer_id())return error_reply('راجع الحساب المرتبط بالطلب.',409);
    if(buyer_id())$payload['subject']=store_subject();
    $payload+=['wooOrderId'=>$order->get_id(),'city'=>$order->get_billing_city(),'shippingFee'=>(float)$order->get_shipping_total(),
        'customerName'=>$order->get_billing_first_name(),'address'=>$order->get_billing_address_1(),'phone'=>$order->get_billing_phone()];
    $saved=pos('store/commit',$payload);
    if(!is_array($saved)){
        if($saved->get_status()===409){
            wc_release_stock_for_order($order);
            $order->delete_meta_data('_vero_key');
            $order->update_status('failed');
        }
        return $saved;
    }
    if(round($saved['total']*100)!==round($order->get_total()*100))return error_reply('راجع إجمالي الطلب مع المتجر.',503);
    if(!$order->update_status('processing'))return error_reply('تعذر تأكيد الطلب. أعد المحاولة بنفس البيانات.',503);
    wc_maybe_reduce_stock_levels($order->get_id());
    wc_release_stock_for_order($order);
    $order->delete_meta_data('_vero_checkout');
    $order->save_meta_data();
    return receipt($order);
}

add_action('woocommerce_admin_order_data_after_order_details',static function($order){
    $used=absint($order->get_meta('_vero_points'));
    $earned=absint($order->get_meta('_vero_earned'));
    $original=absint($order->get_meta('_vero_original'));
    if($original)echo '<p>طلب بديل للطلب رقم '.esc_html($original).' · رصيد الاستبدال '.wp_kses_post(wc_price($order->get_meta('_vero_credit'))).'</p>';
    if($used || $earned)echo '<p>نقاط مستخدمة عند الشراء '.esc_html($used).' · نقاط مكتسبة '.esc_html($earned).'</p>';
});
