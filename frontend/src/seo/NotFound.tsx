import { PublicFooter, PublicHeader } from "./PublicShell";

export function NotFound() {
  return <div className="public-knowledge" data-fitician-theme="dark" lang="fa" dir="rtl"><PublicHeader path="/404" />
    <main className="public-not-found"><h1>صفحه پیدا نشد</h1><p>این نشانی وجود ندارد یا دیگر منتشر نمی‌شود.</p><a href="/">بازگشت به فیتیشن</a></main><PublicFooter />
  </div>;
}
