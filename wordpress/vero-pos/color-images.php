<?php
namespace VeroStore;
defined('ABSPATH') || exit;

// A single photo covers all sizes. Native WooCommerce variation images remain usable.
function color_photos($product, $variants) {
    $saved = (array) $product->get_meta('_vero_color_photos');
    $photos = [];
    foreach ($variants as $variant) {
        $color = $variant['color'];
        if (isset($photos[$color])) continue;
        $id = absint($saved[$color] ?? 0);
        $url = $id ? wp_get_attachment_image_url($id, 'full') : false;
        if (!$url && !empty($variant['imageId'])) {
            $url = wp_get_attachment_image_url($variant['imageId'], 'full');
        }
        if ($url) $photos[$color] = $url;
    }
    return $photos;
}

function product_colors($product) {
    $names = [];
    foreach ($product->get_children() as $id) {
        $item = wc_get_product($id);
        if ($item && $item->is_type('variation')) $names[] = variation_color($item);
    }
    return array_values(array_unique($names));
}

add_action('add_meta_boxes_product', static function () {
    add_meta_box('vero-color-photos', 'VERO — صور الألوان', __NAMESPACE__.'\\color_photo_editor', 'product', 'normal');
});

function color_photo_editor($post) {
    $product = wc_get_product($post->ID);
    $colors = $product && $product->is_type('variable') ? product_colors($product) : [];
    if (!$colors) {
        echo '<p>احفظ ألوان المنتج ومقاساته الأول، وبعدها اختار صورة كل لون.</p>';
        return;
    }
    wp_enqueue_media();
    $saved = (array) $product->get_meta('_vero_color_photos');
    wp_nonce_field('vero_photos_'.$post->ID, 'vero_photos_nonce');
    echo '<p>صورة واحدة لكل مقاسات اللون. لو مفيش صورة محددة، هتظهر صورة المتغيّر من ووكومرس أو الصورة الرئيسية للمنتج.</p>';
    foreach ($colors as $color) {
        $id = absint($saved[$color] ?? 0);
        $src = $id ? wp_get_attachment_image_url($id, 'thumbnail') : false;
        ?>
        <div class="vero-photo-row" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:8px;border-top:1px solid #ddd">
            <strong style="min-width:90px"><?= esc_html($color) ?></strong>
            <input type="hidden" name="vero_photos[<?= esc_attr(hash('sha256', $color)) ?>]" value="<?= esc_attr($id) ?>">
            <img alt="<?= esc_attr($color) ?>" width="60" height="60" style="object-fit:cover" <?= $src ? 'src="'.esc_url($src).'"' : 'hidden' ?>>
            <button type="button" class="button select-photo">اختيار صورة</button>
            <button type="button" class="button-link delete-photo" <?= $id ? '' : 'hidden' ?>>إزالة</button>
        </div>
        <?php
    }
    ?>
    <script>
    document.querySelectorAll('#vero-color-photos .vero-photo-row').forEach(row => {
        const input = row.querySelector('input'), img = row.querySelector('img'), clear = row.querySelector('.delete-photo');
        clear.onclick = () => {
            input.value = '0';
            img.removeAttribute('src');
            img.hidden = clear.hidden = true;
        };
        row.querySelector('.select-photo').onclick = () => {
            const picker = wp.media({title: 'صورة اللون ' + img.alt, library: {type: 'image'}, multiple: false});
            picker.on('select', () => {
                const file = picker.state().get('selection').first().toJSON();
                input.value = file.id;
                img.src = file.sizes?.thumbnail?.url || file.url;
                img.hidden = clear.hidden = false;
            });
            picker.open();
        };
    });
    </script>
    <?php
}

add_action('woocommerce_admin_process_product_object', static function ($product) {
    $id = $product->get_id();
    if (!$product->is_type('variable') || !current_user_can('edit_post', $id)
        || !isset($_POST['vero_photos_nonce']) || !is_string($_POST['vero_photos_nonce'])
        || !wp_verify_nonce(wp_unslash($_POST['vero_photos_nonce']), 'vero_photos_'.$id)
        || !is_array($_POST['vero_photos'] ?? null)) return;
    $saved = (array) $product->get_meta('_vero_color_photos');
    foreach (product_colors($product) as $color) {
        $value = $_POST['vero_photos'][hash('sha256', $color)] ?? null;
        if (!is_string($value) || !ctype_digit($value)) continue;
        $photo = absint($value);
        if (!$photo) unset($saved[$color]);
        elseif (wp_attachment_is_image($photo) && current_user_can('read_post', $photo)) $saved[$color] = $photo;
    }
    $product->update_meta_data('_vero_color_photos', $saved);
});
