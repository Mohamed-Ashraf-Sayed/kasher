<?php
defined('ABSPATH') || exit;
// Older installs still use the original name in their WordPress options.
add_filter('option_blogname', static function($name){
    return preg_match('/^(?:[FV]ERO(?: STORE)?(?: *\| *فيرو ستور)?|فيرو ستور)$/iu',trim($name)) ? 'VERO' : $name;
});
add_action('after_setup_theme',static function(){
    add_theme_support('title-tag');
    add_theme_support('post-thumbnails');
    add_theme_support('woocommerce');
});
function vero_campaigns(){
    return [
        ['winter','WINTER COLLECTION 2026','أناقة الشتاء','مجموعة الشتاء'],
        ['slide-0','THE DENIM EDIT','عالم الدنيم','الدنيم'],
        ['slide-1','VERO ACCESSORIES','تفاصيل الإطلالة','الإكسسوارات'],
    ];
}
add_action('customize_register',static function($customizer){
    $customizer->add_section('vero_collection',['title'=>'صور وعناوين المتجر','priority'=>25]);
    foreach(vero_campaigns() as $n=>[$asset,$label,$title,$group]){
        $id='vero_'.$n.'_image';
        $customizer->add_setting($id,['sanitize_callback'=>'esc_url_raw']);
        $customizer->add_control(new WP_Customize_Image_Control($customizer,$id,[
            'section'=>'vero_collection','label'=>'صورة الحملة '.($n+1)
        ]));
        foreach(['title'=>['العنوان',$title],'label'=>['النص العلوي',$label],'group'=>['اسم القسم عند الضغط',$group]] as $key=>[$name,$value]){
            $key='vero_'.$n.'_'.$key;
            $customizer->add_setting($key,['default'=>$value,'sanitize_callback'=>'sanitize_text_field']);
            $customizer->add_control($key,['section'=>'vero_collection','label'=>$name]);
        }
    }
});
function vero_is_store(){
    return is_front_page() || (function_exists('is_woocommerce')&&(is_shop()||is_product()||is_product_category()));
}
add_filter('template_include',static function($template){
    return vero_is_store()?get_theme_file_path('index.php'):$template;
},99);
add_action('wp_enqueue_scripts',static function(){
    if(!vero_is_store())return;
    foreach(['woocommerce-layout','woocommerce-smallscreen','woocommerce-general','wp-block-library','global-styles','classic-theme-styles'] as $id)
        wp_dequeue_style($id);
    $base=get_theme_file_uri('assets');
    wp_enqueue_style('vero',$base.'/store.css',[],filemtime(get_theme_file_path('assets/store.css')));
    wp_enqueue_script('vero',$base.'/store.js',[],filemtime(get_theme_file_path('assets/store.js')),true);
    $slides=[];
    foreach(vero_campaigns() as $n=>[$asset,$label,$title,$group]){
        $slides[]=[
            'image'=>get_theme_mod('vero_'.$n.'_image')?:$base.'/'.$asset.'.webp',
            'label'=>get_theme_mod('vero_'.$n.'_label',$label),
            'title'=>get_theme_mod('vero_'.$n.'_title',$title),
            'group'=>get_theme_mod('vero_'.$n.'_group',$group)
        ];
    }
    $initial='';
    if(function_exists('is_product')){
        if(is_product())$initial='#product='.rawurlencode(wc_get_product(get_queried_object_id())->get_sku());
        elseif(is_product_category())$initial='#collection='.rawurlencode(get_queried_object()->name);
        elseif(is_shop())$initial='#collection='.rawurlencode('كل المنتجات');
    }
    wp_add_inline_script('vero','window.veroShop='.wp_json_encode([
        'account'=>rest_url('vero/v1/account'),'nonce'=>wp_create_nonce('wp_rest'),
        'reset'=>wp_lostpassword_url(home_url('/#account')),'demo'=>wp_get_environment_type()==='local',
        'endpoint'=>rest_url('vero/v1/store'),'home'=>home_url('/'),'slides'=>$slides,
        'initial'=>$initial,'brand'=>get_bloginfo('name')
    ],JSON_HEX_TAG|JSON_HEX_AMP|JSON_HEX_APOS|JSON_HEX_QUOT).';','before');
},100);

add_action('template_redirect', static function(){if(vero_is_store())nocache_headers();});
