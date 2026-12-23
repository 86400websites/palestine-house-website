/* While a library page is being prepared (PL1). It is sent BEFORE the page's
   own approval check has run, so it must name nothing and carry nothing of
   the library (review round 3, finding 4): it is the site's own route
   loading mark, the same markup every other route shows. Kept as a boundary
   here so the platform chrome stays in place while a library page loads. */

export { default } from "@/app/loading";
