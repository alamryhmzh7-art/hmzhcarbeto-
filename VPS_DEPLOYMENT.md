# 🚀 دليل تشغيل البوت والتطبيق 24/7 على سيرفر VPS وربط تطبيق الجوال

تم تجهيز المشروع بالكامل للعمل على سيرفر **VPS** (Ubuntu/Debian) عبر **PM2** مع ربط تطبيق الجوال (Android APK / Web) بالسيرفر ليتم تنفيذ جميع التحليلات، مسح السوق، وتداول البوت على موارد السيرفر بالكامل بدلاً من الهاتف.

---

## 1) نقل الكود إلى السيرفر (VPS)

من جهازك أو عبر GitHub داخل السيرفر:
```bash
# مثال عبر Git:
git clone <YOUR_REPO_URL> trading-bot
cd trading-bot

# أو عبر scp / rsync من جهازك:
# rsync -avz --exclude node_modules --exclude dist --exclude www ./ root@YOUR_VPS_IP:/root/trading-bot
```

---

## 2) إعداد ملف البيئة `.env`

```bash
cp .env.example .env
nano .env
```
قم بتعبئة القيم الأساسية:
```env
GEMINI_API_KEY="مفتاح_جيميناي_الخاص_بك"
PORT=3000
NODE_ENV=production
# اختياري: رمز حماية إضافي إذا أردت قفل وصول API السيرفر بتوكن مخصص
VPS_ACCESS_TOKEN=""
```

---

## 3) التشغيل المستمر 24/7 باستخدام PM2

يمكنك تشغيل السكربت التلقائي الجاهز:
```bash
chmod +x deploy-vps.sh
./deploy-vps.sh
```
أو تنفيذ الخطوات يدوياً:
```bash
npm install
npm run build
npm install -g pm2
mkdir -p logs
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```
> **ملاحظة مهمة:** ملف `ecosystem.config.cjs` مضبوط على `instances: 1` (`exec_mode: 'fork'`) لمنع تكرار صفقات البوت أو تداخل اتصال Binance WebSocket، مع إعادة تشغيل تلقائية عند أي خطأ أو استهلاك ذاكرة مرتفع.

### أوامر متابعة البوت على السيرفر:
- عرض الحالة: `pm2 status`
- متابعة السجلات الحية: `pm2 logs hamza-trading-bot`
- إعادة التحميل بعد تحديث الكود: `npm run build && pm2 reload ecosystem.config.cjs --update-env`

### فتح المنفذ في جدار الحماية (UFW):
```bash
sudo ufw allow 3000/tcp
```
*(اختياري ومُوصى به للإنتاج)* يمكنك وضع Nginx مع شهادة SSL مجانية (`certbot`) وتوجيه الدومين `https://bot.yourdomain.com` إلى `http://127.0.0.1:3000`.

---

## 4) ربط تطبيق الجوال بالسيرفر عبر APIs

1. افتح تطبيق الجوال (أو واجهة الويب) وانتقل إلى: **الأمان (Security) ← ربط API** (أسفل الصفحة في قسم **ربط التطبيق بسيرفر الـ VPS**).
2. أدخل رابط السيرفر الخاص بك:
   - مثال بالـ IP: `http://YOUR_VPS_IP:3000`
   - أو مثال بالدومين: `https://bot.yourdomain.com`
3. إذا وضعت `VPS_ACCESS_TOKEN` في `.env` على السيرفر، أدخله في خانة **رمز حماية السيرفر**.
4. تأكد من تفعيل خيار **الاعتماد الكلي على السيرفر (تخفيف الحمل عن الهاتف)** ثم اضغط **حفظ وربط السيرفر**.
5. انسخ عنوان **IP السيرفر** الظاهر أسفل القسم وأضفه في قيود IP لمفتاح **Binance API** داخل حسابك لتعزيز الأمان.
