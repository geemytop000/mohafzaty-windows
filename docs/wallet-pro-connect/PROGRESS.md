# Wallet Pro Connect: التقدم

- الفرع: feature/wallet-pro-connect-pilot (من main cfe762b)
- ملاحظة: الفرع القديم feature/wallet-pro-connect-pilot والـ commit cffa0b9 غير موجودين في GitHub. تم البناء من الصفر في connect/ ولا يوجد كود قديم مستعاد.
- الحالة: المرحلة الأولى (منطق فقط، معزول، بدون واجهة، بدون Android، بدون Firebase، مش منشور).

## الجدول (VERIFIED COMPLETE = اختبار آلي ناجح على بيانات اصطناعية)
| المتطلب | الحالة | ملاحظة |
|---|---|---|
| تطبيع الأرقام العربية/الفارسية/الإنجليزية والمبالغ بالقروش الصحيحة | VERIFIED COMPLETE | اختبارات digits |
| حجب OTP/PIN/كلمات المرور قبل التحليل | VERIFIED COMPLETE (قائمة كلمات محدودة) | لا يغطي كل الصيغ الممكنة |
| محرك تحليل بقواعد تصريحية + مؤشر ثقة + اتجاه الحركة منفصل عن التصنيف | VERIFIED COMPLETE | |
| حزم قواعد موقعة (Ed25519)، رفض غير الموقع/المعدل، آخر نسخة صالحة، Rollback، حدود التعقيد | VERIFIED COMPLETE | مفاتيح اختبار مؤقتة فقط |
| قوالب Vodafone / Orange / e& / WE | NOT VERIFIED | القوالب الموجودة اصطناعية (Vodafone استلام/إرسال، Orange سحب/استرداد). مفيش قالب لـ e& و WE. مفيش عينات حقيقية. لا يُعتبر أي مزود مدعومًا. |
| صندوق وارد (New/Pending Review/Conflict/Reviewed/Matched/Rejected) | VERIFIED COMPLETE (منطق في الذاكرة) | Approved/Posted/Reversed محجوزة ومرفوضة |
| منع التكرار: Idempotency Key منفصل عن هوية المعاملة، طلبات متزامنة، إعادة الإرسال، جهازين | VERIFIED COMPLETE (Mock ذري داخل العملية) | الذرية الحقيقية متعددة الأجهزة تحتاج Firestore transaction: NOT VERIFIED |
| عزل المؤسسات والأدوار (مالك/مراجع/موظف/غريب) | PASS على Mock فقط | مش دليل على أمان الإنتاج. firestore.rules غير موجود في الريبو |
| تعارض المراجعين (إصدار متفائل) | VERIFIED COMPLETE | |
| قائمة مزامنة أوفلاين: Backoff + Jitter، حد الحجم، مدة الاحتفاظ، لا فقدان صامت، لا نص خام | VERIFIED COMPLETE (منطق) | WorkManager على Android: MISSING |
| لا تعديل أرصدة/قيود | VERIFIED COMPLETE | الوحدة بلا أي وصول لدفتر الحسابات |
| Feature flag افتراضيًا مغلق + Kill switch | VERIFIED COMPLETE | |
| معاينة قبل الإرسال في Android / ShareReceiverActivity | MISSING | لم أعدل Android ولم أبنِه |
| واجهة صندوق الوارد (RTL، موبايل/كمبيوتر) | MISSING | |
| اختبار على جهاز أو Emulator Android | NOT RUN | |
| Firebase Emulator / قواعد Firestore | BLOCKED | لا توجد قواعد في الريبو ولا مشروع Firebase |
| QR Pairing، إدارة الأجهزة، NotificationListener، الترحيل المحاسبي | MISSING (مقصود) | تحتاج موافقة مستقلة. التصميم المختصر في docs/wallet-pro-connect/DESIGN-FUTURE.md |

## مشكلة موجودة في الكود الحالي (لم أغيّرها)
ShareReceiverActivity يرسل نص الرسالة الخام كاملًا (حتى 4000 حرف، Base64) داخل رابط الـ fragment (#incoming=...). ده بيخالف قاعدة "لا نص خام في URL". الإصلاح لازم يتم مع التحليل المحلي على Android قبل أي تفعيل. ملحوظة: الـ fragment ما بيتبعتش للسيرفر لكن ممكن يظهر في سجل المتصفح.

## الخطوة الجاية
1. عينات حقيقية مجهولة الهوية بموافقة من محلات لكل مزود، ثم قوالب واختبارات.
2. تحليل الرسالة داخل ShareReceiverActivity (Java) وإرسال الملخص فقط بدل النص الخام.
3. واجهة صندوق الوارد.
4. Firebase Emulator بعد توفر قواعد Firestore.
تشغيل الاختبارات: cd connect && npm test
