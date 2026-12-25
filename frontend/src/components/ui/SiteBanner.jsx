import { useLayoutEffect, useRef } from "react";

/** Announcement for everyone; maintenance for developers and on the login page, which stay open. */
export default function SiteBanner({ announcement, maintenance }) {
  const ref = useRef(null);

  // Full-height pages (.h-app) leave room for the banner.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const observer = new ResizeObserver(() =>
      root.style.setProperty("--announcement-height", `${ref.current?.offsetHeight ?? 0}px`),
    );
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--announcement-height");
    };
  }, []);

  const line = "px-4 py-2 text-center text-sm font-medium break-words";
  return (
    <div ref={ref} role="status">
      {maintenance && <p className={`${line} bg-red-700 text-white`}>Site fermé pour maintenance : {maintenance}</p>}
      {announcement && <p className={`${line} bg-gold text-navy`}>{announcement}</p>}
    </div>
  );
}
