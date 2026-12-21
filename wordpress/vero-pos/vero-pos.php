<?php
/**
 * Plugin Name: VERO | ربط الكاشير
 * Description: كتالوج فيرو، طلبات الدفع عند الاستلام، الشحن والمرتجعات من نظام الكاشير.
 * Requires Plugins: woocommerce
 * Requires PHP: 8.1
 * Version: 1.4.0
 */
namespace VeroStore;
defined('ABSPATH') || exit;
require_once __DIR__.'/order-statuses.php';
require_once __DIR__.'/account.php';
require_once __DIR__.'/whatsapp.php';
require_once __DIR__.'/returns.php';
require_once __DIR__.'/refunds.php';
require_once __DIR__.'/store-benefits.php';
require_once __DIR__.'/exchanges.php';
require_once __DIR__.'/color-images.php';
add_action('before_woocommerce_init', static function(){
    if(class_exists(\Automattic\WooCommerce\Utilities\FeaturesUtil::class)){
        \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility('custom_order_tables',__FILE__,true);
    }
});

// The POS sends its own two-level category tree. Keep real WooCommerce terms for filtering in wp-admin.
function term_id($name,$parent=0){
    $term=term_exists($name,'product_cat',$parent);
    if(!$term) $term=wp_insert_term($name,'product_cat',['parent'=>$parent]);
    return is_wp_error($term)?0:(int)$term['term_id'];
}
add_action('woocommerce_rest_insert_product_object', static function($product,$request){
    $meta=array_column((array)$request->get_param('meta_data'),'value','key');
    if(empty($meta['_vero_section'])) return;
    $root=term_id($meta['_vero_section']);
    $leaf=$meta['_vero_category']??'';
    $child=$leaf&&$leaf!==$meta['_vero_section']?term_id($leaf,$root):0;
    if($root) wp_set_object_terms($product->get_id(),$child?[$root,$child]:[$root],'product_cat');
},10,2);
add_filter('woocommerce_webhook_deliver_async',static function($async,$hook){
    return defined('VERO_API_URL') && $hook->get_delivery_url()===VERO_API_URL.'/api/public/webhooks/woocommerce'?false:$async;
},10,2);

function error_reply($message,$status=400){
    return new \WP_REST_Response(['error'=>$message],$status,['Cache-Control'=>'no-store']);
}
function pos($path,$data=null){
    if(!defined('VERO_API_URL')||!defined('VERO_API_KEY'))return error_reply('ربط الكاشير غير مكتمل.',503);
    $args=['headers'=>['x-api-key'=>VERO_API_KEY,'Content-Type'=>'application/json'],'redirection'=>0,'timeout'=>10];
    if($data!==null){$args['method']='POST';$args['body']=wp_json_encode($data);}
    $response=wp_remote_request(VERO_API_URL.'/api/public/v1/'.$path,$args);
    if(is_wp_error($response))return error_reply('تعذّر الاتصال بالكاشير.',503);
    $status=wp_remote_retrieve_response_code($response);
    $json=json_decode(wp_remote_retrieve_body($response),true);
    if(in_array($status,[400,409],true))return error_reply($json['error']??'راجع تفاصيل الطلب.',409);
    if($status===404)return error_reply('جاري تسجيل الطلب، حاول التحديث بعد لحظات.',409);
    if($status!==200||!is_array($json))return error_reply('تعذر تحميل بيانات الكاشير.',503);
    return $json;
}

function variation_color($item){
    foreach($item->get_attributes() as $key=>$val){
        if(is_string($val) && $val!=='' && in_array(strtolower(urldecode($key)),['اللون','لون','pa_color','color','colour','pa_colour','pa_اللون'],true))return $val;
    }
    return 'موحد';
}
function variant($item,$colors){
    $values=[];
    foreach($item->get_attributes() as $key=>$val){
        if(is_string($val)) $values[urldecode($key)]=$val;
    }
    $color=variation_color($item);
    $size=$values['المقاس']??$values['pa_size']??$values['size']??'مقاس واحد';
    $qty=$item->is_in_stock()&&$item->is_purchasable()?($item->managing_stock()?(int)$item->get_stock_quantity():99):0;
    return ['imageId'=>$item->is_type('variation')?(absint($item->get_meta('_vero_pos_photo')) ?: $item->get_image_id('edit')):0,'sku'=>$item->get_sku(),'size'=>$size,'color'=>$color,'colorHex'=>$colors[$color]??null,
        'price'=>(float)$item->get_price(),'inStock'=>max(0,$qty)];
}
function catalog(){
    $products=[];
    $parents=wc_get_products(['status'=>'publish','type'=>['variable','simple'],'limit'=>-1,'orderby'=>'ID','order'=>'DESC']);
    foreach($parents as $p){
        if(!$p->get_sku()||$p->get_catalog_visibility()==='hidden'||post_password_required($p->get_id()))continue;
        $colors=json_decode((string)$p->get_meta('_vero_colors'),true)?:[];
        $vars=[];
        if($p->is_type('variable')){
            foreach($p->get_children() as $child){
                $item=wc_get_product($child);
                if($item && $item->get_status()==='publish' && $item->get_sku('edit') && $item->get_price()!=='')$vars[]=variant($item,$colors);
            }
        }else if($p->get_price()!=='')$vars[]=variant($p,$colors);
        if(!$vars)continue;
        $category='';$section='';
        foreach($p->get_category_ids() as $id){
            $term=get_term($id,'product_cat');
            if(is_wp_error($term)||!$term)continue;
            if($term->parent){
                $category=$term->name;
                $parent=get_term($term->parent,'product_cat');
                if($parent && !is_wp_error($parent))$section=$parent->name;
                break;
            }
            $section=$term->name;
        }
        $images=[];
        foreach(array_unique(array_merge([$p->get_image_id()],$p->get_gallery_image_ids())) as $id){
            $image=wp_get_attachment_image_url($id,'full');
            if($image)$images[]=$image;
        }
        $photos=color_photos($p,$vars);
        foreach($vars as $i=>$variant)unset($vars[$i]['imageId']);
        $images=array_values(array_unique(array_merge($images,array_values($photos))));
        $price=min(array_column($vars,'price'));
        $products[]=['modelCode'=>$p->get_sku(),'name'=>wp_specialchars_decode($p->get_name()),
            'description'=>wp_strip_all_tags($p->get_description()),'category'=>$category?:$section,'section'=>$section,
            'season'=>$p->get_meta('_vero_season'),'images'=>$images,'colorImages'=>(object)$photos,'price'=>$price,
            'regularPrice'=>(float)($p->is_type('variable')?$p->get_variation_regular_price('min'):$p->get_regular_price()),
            'webPrice'=>null,'variants'=>$vars];
    }
    $settings=pos('store/config');
    $rates=is_array($settings)?$settings['rates']:[];
    return new \WP_REST_Response(['products'=>$products,'rates'=>$rates,'whatsapp'=>wa_mode(),'returnDays'=>$settings['returnDays']??0,'preview'=>false],200,['Cache-Control'=>'no-store']);
}

// Do not store the raw tracking code. Only the customer receives it.
function by_reference($ref){
    $orders=wc_get_orders(['type'=>'shop_order','limit'=>1,'meta_query'=>[['key'=>'_vero_key','value'=>hash('sha256',$ref)]]]);
    return $orders[0]??null;
}
function receipt($order){
    return new \WP_REST_Response(['number'=>(int)$order->get_id(),'total'=>(float)$order->get_total()],200,['Cache-Control'=>'no-store']);
}
function checkout($body){
    $ref=$body['reference'];
    $existing=by_reference($ref);
    if($existing)return $existing->has_status('checkout-draft')?confirm_reserved_order($existing):receipt($existing);
    $name=sanitize_text_field($body['customerName']??'');
    $phone=sanitize_text_field($body['phone']??'');
    $address=sanitize_text_field($body['address']??'');
    $city=sanitize_text_field($body['city']??'');
    $items=$body['items']??[];
    if(mb_strlen($name)<2||mb_strlen($name)>100||mb_strlen($address)<5||mb_strlen($address)>400||
        !preg_match('/^01[0125][0-9]{8}$/D',$phone)||!is_array($items)||!$items||count($items)>60)
        return error_reply('راجع الاسم ورقم الموبايل والعنوان والقطع.');
    if('yes'!==(get_option('woocommerce_cod_settings')['enabled']??''))return error_reply('الدفع عند الاستلام متوقف.',409);
    $rates=pos('shipping-rates');
    if(!is_array($rates))return $rates;
    $fee=array_column($rates,'fee','governorate')[$city]??null;
    if($fee===null||(float)$fee!==(float)($body['shippingFee']??-1))return error_reply('راجع تكلفة التوصيل للمحافظة.',409);
    $products=[];$lines=[];
    foreach($items as $row){
        $sku=$row['sku']??'';$qty=$row['quantity']??0;
        if(!is_string($sku)||!$sku||!is_int($qty)||$qty<1||$qty>99||isset($products[$sku]))return error_reply('راجع الكمية المطلوبة.');
        $item=wc_get_product(wc_get_product_id_by_sku($sku));
        if(!$item||$item->get_sku()!==$sku||!$item->is_type(['simple','variation'])||!$item->is_purchasable()||
            $item->get_status()!=='publish'||!$item->is_in_stock()||!$item->has_enough_stock($qty)||
            (float)$item->get_price()!==(float)($row['price']??-1))return error_reply('السعر أو المخزون اتغيّر. راجع الحقيبة.',409);
        $parent=$item->get_parent_id()?wc_get_product($item->get_parent_id()):$item;
        if(!$parent||$parent->get_status()!=='publish'||$parent->get_catalog_visibility()==='hidden'||post_password_required($parent->get_id()))
            return error_reply('المنتج غير متاح.',409);
        $products[$sku]=$item;$lines[$sku]=$qty;
    }
    $cart=store_cart($body);
    $q=pos('store/quote',$cart);
    if(!is_array($q))return $q;
    if(($body['stamp']??'')!==$q['stamp'] && (isset($body['stamp']) || $q['discount'] || $q['points']))
        return error_reply('العرض اتغير. راجع الخصم والإجمالي قبل التأكيد.',409);
    $order=new \WC_Order();
    unset($cart['subject']);
    $order->update_meta_data('_vero_checkout',$cart+['stamp'=>$q['stamp']]);
    $order->update_meta_data('_vero_points',$q['points']);
    $order->update_meta_data('_vero_points_discount',$q['pointsDiscount']);
    $net=array_column($q['items'],'total','sku');
    if($q['couponCode']){
        $coupon=new \WC_Order_Item_Coupon();
        $coupon->set_code($q['couponCode']);
        $coupon->set_discount($q['discount']);
        $order->add_item($coupon);
    }
    $order->set_created_via('vero');
    if(buyer_id()){
        $order->set_customer_id(buyer_id());
        $order->set_billing_email(wp_get_current_user()->user_email);
    }
    if(wa_mode()!=='off' && ($body['whatsapp']??false)===true){
        $order->update_meta_data('_vero_wa_optin',time());
        $order->update_meta_data('_vero_wa_mode',wa_mode());
        $order->update_meta_data('_vero_wa_phone',wp_hash($phone));
    }
    $order->set_currency(get_woocommerce_currency());
    $order->set_payment_method('cod');
    $order->set_payment_method_title('الدفع عند الاستلام');
    $contact=['first_name'=>$name,'address_1'=>$address,'city'=>$city,'country'=>'EG','phone'=>$phone];
    $order->set_address($contact,'billing');
    $order->set_address($contact,'shipping');
    $order->update_meta_data('_vero_key',hash('sha256',$ref));
    foreach($lines as $sku=>$qty){
        $line=new \WC_Order_Item_Product();
        $line->set_product($products[$sku]);
        $line->set_quantity($qty);
        $line->set_subtotal(wc_format_decimal($products[$sku]->get_price()*$qty,2));
        $line->set_total(wc_format_decimal($net[$sku],2));
        $order->add_item($line);
    }
    $shipping=new \WC_Order_Item_Shipping();
    $shipping->set_method_id('vero_pos');
    $shipping->set_method_title('توصيل إلى '.$city);
    $shipping->set_total($fee);
    $order->add_item($shipping);
    $order->set_status('checkout-draft');
    $order->calculate_totals(false);
    try {
        wc_reserve_stock_for_order($order);
    } catch(\Throwable $e){
        $order->delete_meta_data('_vero_key');
        $order->update_status('failed');
        return error_reply('الكمية لم تعد متاحة.',409);
    }
    return confirm_reserved_order($order);
}

function submit($r){
    global $wpdb;
    if(!$r->is_json_content_type()||strlen($r->get_body())>20000)return error_reply('طلب غير صالح.');
    $body=$r->get_json_params();
    if(($body['action']??'')==='quote')return quote_cart($body);
    $ref=$body['reference']??null;
    $by_account=($body['action']??'')==='track' && is_string($ref) && preg_match('/^account:([1-9][0-9]{0,12})$/D',$ref,$matches);
    if(!$by_account && (!is_string($ref)||!wp_is_uuid($ref,4)))return error_reply('راجع كود المتابعة.');
    if(($body['action']??'')==='track'){
        if($by_account){
            $order=buyer_id()?wc_get_order((int)$matches[1]):false;
            if(!$order||$order->get_type()!=='shop_order'||$order->get_created_via()!=='vero'||(int)$order->get_customer_id()!==buyer_id())
                return error_reply('الطلب غير متاح للحساب الحالي.',404);
            $ref=wp_generate_uuid4();
        } else $order=by_reference($ref);
        if(!$order)return error_reply('كود المتابعة غير صحيح.',404);
        if(($body['stopWhatsapp']??false)===true && $order->get_meta('_vero_wa_optin')){
            $order->delete_meta_data('_vero_wa_optin');
            $order->save_meta_data();
        }
        $payload=['reference'=>$ref,'wooOrderId'=>$order->get_id()];
        $cancel=($body['cancel']??false)===true;
        if($cancel || isset($body['request']['replacementSku'])){
            if(!$by_account || !wp_verify_nonce($r->get_header('X-WP-Nonce'),'wp_rest') ||
                untrailingslashit(get_http_origin()?:'')!==untrailingslashit(home_url()))return error_reply('افتح الطلب من حساب صاحبه.',403);
            if($cancel)$payload['cancel']=true;
        }
        if(isset($body['request']))$payload['request']=$body['request'];
        $receipt=pos('store/order',$payload);
        if(!is_array($receipt))return $receipt;
        $receipt['number']=$order->get_id();
        $receipt['canCancel']=$by_account && !empty($receipt['canCancel']);
        foreach($receipt['returns'] as $k=>$row){
            if(!empty($row['replacement']))$receipt['returns'][$k]['nextOrder']=absint($order->get_meta('_vero_child_'.absint($row['number'])));
        }
        $receipt['whatsapp']=(bool)$order->get_meta('_vero_wa_optin');
        return new \WP_REST_Response($receipt,200,['Cache-Control'=>'no-store']);
    }
    // Serialize retries and stock checks in this store, including on HPOS.
    $lock='vero_'.md5($wpdb->prefix.DB_NAME);
    if(!$wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s, 8)',$lock)))return error_reply('المتجر مشغول. حاول مجددًا.',503);
    try{return checkout($body);}
    finally{$wpdb->get_var($wpdb->prepare('SELECT RELEASE_LOCK(%s)',$lock));}
}
add_action('rest_api_init',static function(){
    register_rest_route('vero/v1','/store',[
        ['methods'=>'GET','callback'=>__NAMESPACE__.'\\catalog','permission_callback'=>'__return_true'],
        ['methods'=>'POST','callback'=>__NAMESPACE__.'\\submit','permission_callback'=>'__return_true']
    ]);
});
