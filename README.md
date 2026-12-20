# LearnLoot Vault — Real E-Commerce Website

Courses aur digital products bechne ki fully working website:
**Frontend + Backend + Database + Login + Cashfree Payment + Email delivery + Admin panel**

## Kya-kya kaam karta hai
- 12 products (6 INR: ₹49–₹999, 6 USD: $2–$30) database se aate hain
- User signup / login (JWT), orders user account se link hote hain
- Cart → Cashfree checkout (UPI / Card / NetBanking, domestic + international cards)
- Payment confirm hote hi secure download token banta hai
- Download link email par bhi jata hai (SMTP set karne par)
- Admin panel: stats, orders list, product add/toggle, revenue
- Phone + PC dono responsive

## Pehli baar setup (PC par)
1. Node.js install karo (v18+) — https://nodejs.org
2. Is folder me terminal kholo:
   ```
   npm install
   ```
3. `.env.example` ko copy karke `.env` banao aur values bharo:
   - `JWT_SECRET` — lamba random string (48+ chars)
   - `CASHFREE_APP_ID` / `CASHFREE_SECRET_KEY` — Cashfree dashboard se (pehle TEST/sandbox keys)
   - `SMTP_HOST/USER/PASS` — Gmail ke liye App Password (Google Account → Security → App passwords)
   - `ADMIN_EMAIL` — tumhara admin email
   - `APP_URL` — local test ke liye `http://localhost:3000`, live par apna domain
4. Server chalao:
   ```
   npm start
   ```
5. Browser me kholo:
   - Shop: http://localhost:3000
   - Admin: http://localhost:3000/admin.html
6. Admin pehli baar: admin page par email + password (10+ chars) daal kar **"Admin Banao"** dabao, phir **"Login Karo"**.

## Cashfree payment kaise milega
- Account banao: https://www.cashfree.com (PAN, Aadhaar, bank details)
- Dashboard → Developers → API Keys se test keys lo → `.env` me daalo
- Test mode me `CASHFREE_API_BASE=https://sandbox.cashfree.com/pg` rakho
- Live jane par merchant verify hone ke baad **live keys** lekar `CASHFREE_API_BASE=https://api.cashfree.com/pg` kar do
- Webhook URL dashboard me set karo: `https://your-domain.com/api/webhooks/cashfree`
  (webhook signature server par verify hota hai — bina sahi signature ke order paid nahi hota)

## Download links
Product ki asli file ka link admin panel se har product me set hota hai (`download_url`).
Customer ko jo link milta hai wo secure token wala hota hai:
`/api/downloads/<token>` → ye asli file URL par redirect karta hai.

## Live karna (internet par)
- Sabse aasan: **Render / Railway / Fly.io** par repo deploy karo, env vars dashboard me daal do
- Domain jodna: Cloudflare DNS se domain ko server par point karo, HTTPS auto mil jayega (Render/Railway par)
- Database abhi SQLite file (`data.sqlite`) hai — chhote store ke liye theek hai. Zyada traffic par Postgres par shift kar lena, code structure wahi rahega.

## Security notes
- `.env` kabhi share mat karna, Git me commit mat karna (`.gitignore` me hai)
- Passwords bcrypt hash hote hain, JWT 7 din expire hota hai
- Rate-limit login/order endpoints par laga hai
- Admin ke bina koi product/order change nahi kar sakta
