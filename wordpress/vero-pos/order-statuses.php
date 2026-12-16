<?php
namespace VeroStore;
defined('ABSPATH') || exit;

// Keep the native processing, completion and cancellation hooks for stock and emails.
// A returned parcel is distinct from a payment refund, especially for cash on delivery.
const ORDER_LABELS = [
    'wc-processing'     => 'جديد',
    'wc-vero-preparing' => 'بيتجهّز',
    'wc-vero-shipped'   => 'مع شركة الشحن',
    'wc-vero-delivered' => 'في فترة المرتجع',
    'wc-vero-partial'   => 'رجع جزء منه',
    'wc-completed'      => 'مقفول',
    'wc-vero-returned'  => 'مرتجع كامل',
    'wc-cancelled'      => 'ملغي',
];

add_filter('woocommerce_register_shop_order_post_statuses', static function($registered) {
    foreach (ORDER_LABELS as $slug => $label) {
        $count = $label.' <span class="count">(%s)</span>';
        $registered[$slug] = [
            'label' => $label,
            'label_count' => _n_noop($count, $count),
        ] + ($registered[$slug] ?? $registered['wc-processing']);
    }
    return $registered;
});
add_filter('wc_order_statuses', static function($statuses) {
    return ORDER_LABELS + $statuses;
});

// Preserve WooCommerce's paid-state semantics when leaving "processing".
add_filter('woocommerce_order_is_paid_statuses', static function($statuses) {
    return array_merge($statuses, ['vero-preparing','vero-shipped','vero-delivered','vero-partial']);
});
add_action('admin_head', static function(){
    $screen = get_current_screen();
    if (!$screen || !in_array($screen->id, ['woocommerce_page_wc-orders','edit-shop_order','shop_order'],true)) return;
    echo '<style>
        .order-status.status-vero-preparing {background:#fff0ce;color:#794602}
        .order-status.status-vero-shipped {background:#dfeaff;color:#1a488d}
        .order-status.status-vero-delivered {background:#d8f2e8;color:#135943}
        .order-status.status-vero-partial {background:#f5e4ff;color:#643487}
        .order-status.status-vero-returned {background:#fbe2e2;color:#862928}
    </style>';
});
