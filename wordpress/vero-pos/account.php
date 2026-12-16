<?php
namespace VeroStore;
defined('ABSPATH') || exit;

function buyer_id(){
    $user=wp_get_current_user();
    return in_array('customer',$user->roles,true) && !current_user_can('edit_posts') && !current_user_can('manage_woocommerce') ? $user->ID : 0;
}

function account_data(){
    $id=buyer_id();
    if(!$id)return ['staff'=>is_user_logged_in()];
    $customer=new \WC_Customer($id);
    $page=max(1,absint($_GET['orders_page']??1));
    $found=wc_get_orders([
        'type'=>'shop_order','customer_id'=>$id,'created_via'=>'vero','limit'=>10,
        'page'=>$page,'paginate'=>true,'orderby'=>'date','order'=>'DESC',
        'status'=>array_keys(ORDER_LABELS),
    ]);
    $history=[];
    foreach($found->orders as $o){
        if((int)$o->get_customer_id()!==$id||$o->get_created_via()!=='vero')continue;
        $history[]=['number'=>$o->get_id(),'date'=>$o->get_date_created()->date('Y-m-d'),
            'status'=>wc_get_order_status_name($o->get_status()),'total'=>(float)$o->get_total()];
    }
    $loyalty=pos('store/loyalty',['subject'=>store_subject()]);
    return ['loyalty'=>is_array($loyalty)?$loyalty:null,'id'=>$id,'email'=>$customer->get_email(),'name'=>$customer->get_billing_first_name()?:$customer->get_first_name(),
        'phone'=>$customer->get_billing_phone(),'address'=>$customer->get_billing_address_1(),'city'=>$customer->get_billing_city(),
        'orders'=>$history,'pages'=>$found->max_num_pages];
}

function account_request($req){
    $result=static fn($data)=>new \WP_REST_Response($data,200,['Cache-Control'=>'private, no-store']);
    if($req->get_method()==='GET')return $result(account_data());
    if(!$req->is_json_content_type()||strlen($req->get_body())>4096||!wp_verify_nonce($req->get_header('X-WP-Nonce'),'wp_rest')
        || untrailingslashit(get_http_origin()?:'')!==untrailingslashit(home_url()))
        return error_reply('حدّث الصفحة وجرب تاني.',403);
    $body=$req->get_json_params();
    $action=$body['action']??'';
    if($action==='logout' && is_user_logged_in()){
        wp_logout();
        return $result(['ok'=>true]);
    }
    if($action==='link' && buyer_id()){
        $code=strtoupper(str_replace([' ','-'],'',sanitize_text_field($body['code']??'')));
        if(!preg_match('/^[0-9A-F]{12}$/D',$code))return error_reply('راجع كود الربط.');
        $key='vero_link_'.buyer_id();
        $tries=(int)get_transient($key);
        if($tries>=6)return error_reply('حاول بعد ١٠ دقايق.',429);
        set_transient($key,$tries+1,600);
        $linked=pos('store/loyalty',['subject'=>store_subject(),'code'=>$code]);
        if(!is_array($linked))return $linked;
        delete_transient($key);
        return $result(account_data());
    }
    if($action==='address' && buyer_id()){
        $name=sanitize_text_field($body['name']??'');
        $phone=sanitize_text_field($body['phone']??'');
        $city=sanitize_text_field($body['city']??'');
        $address=sanitize_text_field($body['address']??'');
        $settings=pos('store/config');
        if(!is_array($settings))return $settings;
        if(mb_strlen($name)<2||mb_strlen($name)>100||!preg_match('/^01[0125][0-9]{8}$/D',$phone)
            ||mb_strlen($address)<5||mb_strlen($address)>400||!in_array($city,array_column($settings['rates'],'governorate'),true))
            return error_reply('راجع الاسم والموبايل وعنوان التوصيل.');
        $c=new \WC_Customer(buyer_id());
        $c->set_billing_first_name($name);
        $c->set_billing_phone($phone);
        $c->set_billing_city($city);
        $c->set_billing_address_1($address);
        $c->set_billing_country('EG');
        $c->save();
        return $result(account_data());
    }
    if(is_user_logged_in()||!in_array($action,['login','register'],true))return error_reply('راجع حالة تسجيل الدخول.',403);
    $email=trim((string)($body['email']??''));
    $pass=$body['password']??'';
    if(!is_email($email)||!is_string($pass)||!$pass||strlen($pass)>256)return error_reply('راجع البريد الإلكتروني وكلمة المرور.');
    $key='vero_auth_'.wp_hash(($_SERVER['REMOTE_ADDR']??'local').'|'.$action);
    $tries=(int)get_transient($key);
    if($tries>=10)return error_reply('محاولات كتير، جرّب بعد ١٠ دقايق.',429);
    set_transient($key,$tries+1,600);
    if($action==='register'){
        $name=sanitize_text_field($body['name']??'');
        if(mb_strlen($name)<2||mb_strlen($name)>100||mb_strlen($pass)<10||trim($pass)!==$pass)
            return error_reply('اكتب اسمك وكلمة مرور من ١٠ حروف على الأقل من غير مسافات على الطرفين.');
        $id=wc_create_new_customer($email,'',$pass,['first_name'=>$name,'display_name'=>$name]);
        if(is_wp_error($id))return error_reply('تعذّر إنشاء الحساب. لو عندك حساب بالفعل، سجّل الدخول.');
    }
    $u=get_user_by('email',$email);
    if(!$u||!in_array('customer',$u->roles,true)||user_can($u,'edit_posts')||user_can($u,'manage_woocommerce'))
        return error_reply('راجع البريد الإلكتروني وكلمة المرور.',403);
    $logged=wp_signon(['user_login'=>$u->user_login,'user_password'=>$pass,'remember'=>false],is_ssl());
    if(is_wp_error($logged))return error_reply('راجع البريد الإلكتروني وكلمة المرور.',403);
    if($action==='login')delete_transient($key);
    return $result(['ok'=>true]);
}

add_action('rest_api_init',static function(){
    register_rest_route('vero/v1','/account',[
        'methods'=>['GET','POST'],'callback'=>__NAMESPACE__.'\\account_request','permission_callback'=>'__return_true'
    ]);
});
