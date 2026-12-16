<?php
namespace VeroStore;
defined('ABSPATH') || exit;

// Only orders with explicit consent for this phone. Never replay preview events in live mode.
function wa_mode(){
    if(wp_get_environment_type()==='local')return 'preview';
    if(!defined('VERO_WA_ENABLED') || VERO_WA_ENABLED!==true)return 'off';
    foreach(['VERO_WA_TOKEN','VERO_WA_PHONE_ID','VERO_WA_VERSION','VERO_WA_TEMPLATE'] as $key)
        if(!defined($key)||!constant($key))return 'off';
    if(!preg_match('/^v[0-9]+\.[0-9]+$/D',VERO_WA_VERSION)||!ctype_digit((string)VERO_WA_PHONE_ID))return 'off';
    return 'live';
}
function wa_recipient($order){
    if(!$order||$order->get_created_via()!=='vero'||!$order->get_meta('_vero_wa_optin'))return '';
    if(wa_mode()==='live' && $order->get_meta('_vero_wa_mode')!=='live')return '';
    $phone=$order->get_billing_phone();
    if(!preg_match('/^01[0125][0-9]{8}$/D',$phone)||!hash_equals((string)$order->get_meta('_vero_wa_phone'),wp_hash($phone)))return '';
    return '20'.substr($phone,1);
}
function wa_payload($phone,$id,$label,$template){
    return [
        'messaging_product'=>'whatsapp','to'=>$phone,'type'=>'template',
        'template'=>['name'=>$template,'language'=>['code'=>'ar'],'components'=>[
            ['type'=>'body','parameters'=>[
                ['type'=>'text','text'=>(string)$id],['type'=>'text','text'=>$label]
            ]]
        ]]
    ];
}
add_action('woocommerce_order_status_changed',static function($id,$before,$status,$order){
    $label=ORDER_LABELS['wc-'.$status]??null;
    $mode=wa_mode();
    if(!$label||$mode==='off'||!wa_recipient($order))return;
    $meta='_vero_wa_'.$status;
    if($order->get_meta($meta))return;
    $order->update_meta_data($meta,$mode==='preview'?'preview':'queued');
    $order->save_meta_data();
    if($mode==='preview'){
        $extra='';
        if($status==='vero-shipped'){
            $company=sanitize_text_field($order->get_meta('_vero_carrier'));
            $number=sanitize_text_field($order->get_meta('_vero_tracking'));
            if($company)$extra.=" شركة الشحن {$company}.";
            if($number)$extra.=" رقم الشحنة {$number}.";
        }
        $order->add_order_note("محاكاة واتساب محلية، لم تُرسل رسالة. طلبك رقم {$id} من VERO حالته الآن «{$label}».{$extra} تابع التفاصيل من قسم طلباتي في الموقع.");
        return;
    }
    as_enqueue_async_action('vero_wa_send',[(int)$id,$status],'vero-pos',true);
},20,4);

add_action('vero_wa_send',static function($id,$status){
    if(wa_mode()!=='live'||!isset(ORDER_LABELS['wc-'.$status]))return;
    $order=wc_get_order($id);
    $meta='_vero_wa_'.$status;
    if(!$order||$order->get_meta($meta)!=='queued')return;
    $phone=wa_recipient($order);
    if(!$phone||$order->get_status()!==$status){
        $order->update_meta_data($meta,'skipped');
        $order->save_meta_data();
        return;
    }
    $label=ORDER_LABELS['wc-'.$status];
    $order->update_meta_data($meta,'sending');
    $order->save_meta_data();
    $res=wp_remote_post('https://graph.facebook.com/'.VERO_WA_VERSION.'/'.VERO_WA_PHONE_ID.'/messages',[
        'timeout'=>12,'redirection'=>0,
        'headers'=>['Authorization'=>'Bearer '.VERO_WA_TOKEN,'Content-Type'=>'application/json'],
        'body'=>wp_json_encode(wa_payload($phone,$id,$label,VERO_WA_TEMPLATE))
    ]);
    $json=json_decode(wp_remote_retrieve_body($res),true);
    $ok=wp_remote_retrieve_response_code($res)===200 && !empty($json['messages'][0]['id']);
    $order->update_meta_data($meta,$ok?'accepted':'unconfirmed');
    $order->save_meta_data();
    $order->add_order_note($ok?"قبلت منصة واتساب إشعار «{$label}».":"لم يتأكد إرسال إشعار «{$label}». راجع سجل منصة واتساب قبل إعادة الإرسال.");
},10,2);

// Staff-only inbox for the local demo. The source is the private WooCommerce notes.
add_action('admin_menu',static function(){
    if(wa_mode()!=='preview')return;
    add_submenu_page('woocommerce','محاكاة واتساب','محاكاة واتساب','manage_woocommerce','vero-wa',__NAMESPACE__.'\\wa_preview');
},80);

function wa_preview(){
    if(!current_user_can('manage_woocommerce')||wa_mode()!=='preview')return;
    $prefix='محاكاة واتساب محلية، لم تُرسل رسالة. ';
    $filter=absint($_GET['order_number']??0);
    $query=['type'=>'internal','search'=>trim($prefix),'limit'=>40,'orderby'=>'id','order'=>'DESC'];
    if($filter)$query['order_id']=$filter;
    $notes=wc_get_order_notes($query);
    ?>
    <div class="wrap" id="vero-wa">
      <style>
        #vero-wa{max-width:820px}#vero-wa .wa-head{padding:24px;background:#153e37;color:white;border-radius:12px 12px 0 0;margin-top:20px}
        #vero-wa .wa-head h2{color:inherit;margin:0 0 10px;font-size:20px}#vero-wa .wa-head p{margin:0}
        #vero-wa form{background:white;padding:16px 24px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
        #vero-wa .wa-log{padding:24px;background:#eeeae3;display:grid;gap:16px;border-radius:0 0 12px 12px}
        #vero-wa article{border-radius:12px 2px 12px 12px;background:#fff;max-width:545px;padding:16px 20px;box-shadow:0 1px 2px #0001}
        #vero-wa article p{font-size:15px;line-height:1.8;margin:9px 0 0;color:#142620;overflow-wrap:anywhere}
        #vero-wa article div{display:flex;justify-content:space-between;gap:14px;flex-wrap:wrap;color:#646464}
        #vero-wa article a{font-weight:bold;color:#096652}
      </style>
      <h1>محاكاة إشعارات واتساب</h1>
      <div class="wa-head"><h2>VERO · تحديثات الطلبات</h2>
        <p>معاينات محلية للطلبات اللي وافق أصحابها على الإشعارات. لم يتم إرسال أي رسالة إلى واتساب.</p>
      </div>
      <form method="get">
        <input type="hidden" name="page" value="vero-wa">
        <label for="vero-order">رقم طلب الموقع</label>
        <input type="number" min="1" id="vero-order" name="order_number" value="<?php echo $filter?esc_attr($filter):''; ?>">
        <button class="button button-primary">عرض الرسائل</button>
        <a href="<?php echo esc_url(admin_url('admin.php?page=vero-wa')); ?>">آخر ٤٠ رسالة</a>
      </form>
      <div class="wa-log">
        <?php if(!$notes)echo '<p>مفيش رسائل مطابقة لحد دلوقتي.</p>';
        foreach($notes as $note):
            $order=wc_get_order($note->order_id);
            if(!$order||!str_starts_with($note->content,$prefix))continue; ?>
        <article><div><a href="<?php echo esc_url($order->get_edit_order_url()); ?>">طلب رقم <?php echo (int)$note->order_id; ?></a>
          <time dir="ltr"><?php echo esc_html($note->date_created->date_i18n('Y-m-d · H:i')); ?></time></div>
          <p><?php echo esc_html(substr($note->content,strlen($prefix))); ?></p>
        </article>
        <?php endforeach; ?>
      </div>
    </div>
    <?php
}
