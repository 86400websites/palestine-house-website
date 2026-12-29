import React from "react";

export function Link({ href, children, ...props }: React.ComponentProps<"a">) {
  return <a href={String(href)} {...props}>{children}</a>;
}
export function Image({ src, alt, fill, ...props }: React.ComponentProps<"img"> & { fill?: boolean }) {
  void fill;
  // This isolated fixture deliberately stubs Next's image optimiser.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={String(src)} alt={alt} {...props} />;
}
export function useRouter() {
  return { push: (url: string) => window.location.assign(url), refresh: () => window.location.reload(), replace: (url: string) => window.location.assign(url) };
}
