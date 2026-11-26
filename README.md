# VERO — الكاشير والمخزون وطلبات الأونلاين

نظام كاشير لمحل ملابس VERO، مربوط بمتجر WordPress / WooCommerce، وبيطلّع API لأي موقع تاني.

- `apps/api` — Node.js (Express 5) + Prisma + PostgreSQL
- `apps/web` — Next.js 16 (App Router) + Tailwind 4، واجهة عربية RTL

## التشغيل

```bash
npm install
cp apps/api/.env.example apps/api/.env   # عدّل DATABASE_URL و JWT_SECRET
createdb vero_pos
npm run db:push
npm run db:seed      # بيانات تجريبية — بيمسح البيانات الموجودة
npm run dev:api      # http://localhost:4000
npm run dev:web      # http://localhost:3000
```

حسابات التجربة موجودة أول ملف `apps/api/prisma/seed.ts`. غيّرها قبل التشغيل الفعلي.

## إيه اللي موجود

| المطلوب | التنفيذ |
| --- | --- |
| موديل بكود موحد | الموديل له `modelCode` واحد، وتحته جدول لون × مقاس بالكميات. كود كل قطعة بيتولّد: `VR-1003-02-XL` |
| الجرد | نفس الجدول بيتعدّل مرة واحدة، وكل تغيير بيتسجّل في حركة المخزون |
| مزامنة WordPress | طابور (outbox) بيبعت المنتجات والمخزون للموقع مع إعادة المحاولة، و webhooks بتستقبل الطلبات |
| الطلبات المعلقة | بعد التسليم الطلب بيدخل «فترة المرتجع» (14 يوم افتراضيًا) وبيتقفل لوحده لما تخلص |
| المرتجع | استلام مرتجع كلي أو جزئي بيرجّع القطع للمخزون وللموقع فورًا |
| شركات الشحن | Urgent و J&T موجودين، وأي شركة جديدة بتتضاف من الواجهة |

## ربط WooCommerce

1. من WooCommerce ← الإعدادات ← متقدم ← REST API أنشئ مفتاح بصلاحية Read/Write.
2. في «الإعدادات والربط» اكتب رابط الموقع (https) والمفتاحين واحفظ، ثم «اختبر الاتصال».
3. «اسحب المنتجات من الموقع» بيجيب الموديلات والصور والـ variations الموجودة.
4. ضيف Webhooks في WooCommerce (Order created / Order updated / Product updated) بالـ Delivery URL والـ Secret اللي بيظهروا في نفس الصفحة.
5. فعّل «شغّل المزامنة».

قاعدة المخزون: العدّ في المحل هو المرجع. النظام بيبعت الكمية الفعلية للموقع، والموقع بيبعت الطلبات.

## الـ Public API

كل الطلبات بهيدر `x-api-key` (المفتاح بيتعمل من الإعدادات).

| Method | Path | الوصف |
| --- | --- | --- |
| GET | `/api/public/v1/products?page=1&perPage=50` | الموديلات بالـ variants والمخزون |
| GET | `/api/public/v1/products/:modelCode` | موديل واحد |
| GET | `/api/public/v1/stock?sku=A,B` | مخزون SKUs محددة |
| POST | `/api/public/v1/orders` | إنشاء طلب أونلاين (بيخصم من المخزون) |

```json
{
  "reference": "WEB-1001",
  "customerName": "سارة محمود",
  "phone": "01001234567",
  "address": "12 شارع عباس العقاد",
  "city": "القاهرة",
  "shippingFee": 60,
  "prepaid": false,
  "items": [{ "sku": "VR-1003-01-M", "quantity": 1 }]
}
```

`reference` بيمنع تكرار الطلب لو اتبعت مرتين.

## لسه محتاج بيانات من العميل

- **Urgent و J&T:** إنشاء البوليصة آليًا محتاج مستندات الـ API وبيانات حساب التاجر من كل شركة. حاليًا رقم التتبع بيتكتب يدوي. مكان الربط: `apps/api/src/services/carriers.ts`.
- **WooCommerce:** الكود مكتوب على REST API v3 لكن متجرّبش على المتجر الفعلي لسه.
- **الصور:** بتتسجّل كروابط (وبتتسحب من الموقع). مفيش رفع صور من الجهاز لسه.
