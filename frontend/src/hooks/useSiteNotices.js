import { useEffect, useState } from "react";
import api from "../api/axios";

// Not through axios: a failure here must not send the visitor to an error page.
const read = async () => {
  const res = await fetch(`${api.defaults.baseURL}/site`);
  if (!res.ok) throw new Error(`site notices: ${res.status}`);
  return res.json();
};

/** Announcement and maintenance messages. `closed` when this visitor must see the maintenance page. */
export default function useSiteNotices(affected) {
  const [notices, setNotices] = useState({ announcement: null, maintenance: null });

  useEffect(() => {
    const load = () => read().then(setNotices).catch(() => {});
    const onNotices = (e) => (e.detail ? setNotices(e.detail) : load());
    load();
    window.addEventListener("site:notices", onNotices);
    return () => window.removeEventListener("site:notices", onNotices);
  }, []);

  const closed = affected && Boolean(notices.maintenance);

  // Live connections are cut during maintenance: ask, then restart the app once it is over.
  useEffect(() => {
    if (!closed) return undefined;
    const timer = setInterval(
      () => read().then((data) => (data.maintenance ? setNotices(data) : window.location.reload())).catch(() => {}),
      30000,
    );
    return () => clearInterval(timer);
  }, [closed]);

  return { ...notices, closed };
}
