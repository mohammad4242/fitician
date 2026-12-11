import type { PublicPage } from "./content";
import type { Seo } from "./types";

export const siteOrigin = "https://fitician.fit";

export const appPublicPages: readonly PublicPage[] = [
  { path: "/", title: "فیتیشن؛ برنامه تمرین، تغذیه و تحلیل بدن", description: "فیتیشن؛ همراه هوشمند تمرین، تغذیه و تحلیل بدن برای برنامه‌ای متناسب با زندگی واقعی شما.", sections: [] },
  { path: "/privacy", title: "سیاست حریم خصوصی فیتیشن", description: "اطلاعاتی که فیتیشن پردازش می‌کند، حفاظت از تصاویر خصوصی و کنترل‌های دسترسی و حذف حساب را بشناسید.", sections: [] },
  { path: "/support", title: "راهنما و پشتیبانی فیتیشن", description: "پاسخ به پرسش‌های استفاده از فیتیشن، راهنمای حساب و مسیر ارتباط با پشتیبانی.", sections: [] },
  { path: "/install", title: "نصب فیتیشن روی گوشی", description: "راهنمای نصب وب‌اپ فیتیشن روی اندروید و آیفون و دسترسی آسان به تمرین و تغذیه.", sections: [] },
];

export function canonicalUrl(path: string) {
  return `${siteOrigin}${path}`;
}

export function resolveAppSeo(path: string): Seo {
  const page = appPublicPages.find(candidate => candidate.path === path);
  const crumbs = [{ path: "/", title: "فیتیشن" }];
  if (page && path !== "/") crumbs.push({ path, title: page.title });
  return resolvePageSeo(path, page, crumbs);
}

export function resolvePageSeo(
  path: string,
  page: PublicPage | undefined,
  crumbs: readonly { path: string; title: string }[],
): Seo {
  const canonical = canonicalUrl(page?.path ?? path.split("?")[0]);
  const title = page ? `${page.title} | Fitician` : "فیتیشن | Fitician";
  const description = page?.description ?? "ورود به تجربه شخصی فیتیشن؛ تمرین، تغذیه و پیگیری روند در حساب کاربری.";
  const jsonLd: Record<string, unknown>[] = page ? [
    { "@context": "https://schema.org", "@type": "WebPage", "@id": `${canonical}#page`, url: canonical, name: page.title, description, inLanguage: "fa", isPartOf: { "@id": `${siteOrigin}/#website` } },
  ] : [];
  if (path === "/") jsonLd.push(
    { "@context": "https://schema.org", "@type": "Organization", "@id": `${siteOrigin}/#organization`, name: "Fitician", alternateName: "فیتیشن", url: `${siteOrigin}/`, logo: `${siteOrigin}/pwa/icon-512.png` },
    { "@context": "https://schema.org", "@type": "WebSite", "@id": `${siteOrigin}/#website`, name: "Fitician", alternateName: "فیتیشن", url: `${siteOrigin}/`, inLanguage: "fa", publisher: { "@id": `${siteOrigin}/#organization` } },
  );
  if (page && path !== "/") jsonLd.push({ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: crumbs.map((crumb, index) => ({ "@type": "ListItem", position: index + 1, name: crumb.title, item: canonicalUrl(crumb.path) })) });
  if (page?.article) jsonLd.push({ "@context": "https://schema.org", "@type": "Article", headline: page.title, description, mainEntityOfPage: canonical, inLanguage: "fa", datePublished: page.published, ...(page.updated ? { dateModified: page.updated } : {}), author: { "@type": "Organization", name: "Fitician", url: `${siteOrigin}/about` }, publisher: { "@type": "Organization", name: "Fitician", url: `${siteOrigin}/` }, citation: page.references?.map(ref => ref.url) });
  return { title, description, canonical, robots: page ? "index, follow" : "noindex, follow", ogTitle: title, ogDescription: description, ogImage: `${siteOrigin}/pwa/icon-512.png`, ogUrl: canonical, twitterCard: "summary_large_image", language: "fa", alternates: [], jsonLd, ...page?.seo };
}
