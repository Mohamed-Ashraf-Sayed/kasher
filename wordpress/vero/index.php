<?php defined('ABSPATH') || exit; ?>
<!doctype html>
<html <?php language_attributes(); ?>>
<head>
<meta charset="<?php bloginfo('charset'); ?>">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="<?php echo esc_url(get_theme_file_uri('assets/favicon.svg')); ?>">
<?php wp_head(); ?>
</head>
<body <?php body_class(); ?>>
<?php wp_body_open(); ?>
<?php if(vero_is_store()): ?>
<div id="vero" dir="rtl">
<noscript>فعّل JavaScript للتسوّق واختيار المقاس.</noscript>
</div>
<?php else: ?>
<main style="max-width:1100px;margin:4rem auto;padding:1rem;font-family:system-ui">
<a href="<?php echo esc_url(home_url('/')); ?>"><?php bloginfo('name'); ?></a>
<?php if(have_posts()): while(have_posts()):the_post();the_title('<h1>','</h1>');the_content();endwhile;else: ?>
<h1>الصفحة غير موجودة</h1>
<?php endif; ?>
</main>
<?php endif;wp_footer(); ?>
</body></html>
