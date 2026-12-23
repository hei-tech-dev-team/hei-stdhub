import { useEffect, useState } from "react";
import api from "../../api/axios";

export default function AuthedImage({ id, alt = "Capture du signalement", className = "" }) {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl = null;
    setUrl(null);
    setFailed(false);
    api
      .get(`/reports/attachments/${id}`, { responseType: "blob" })
      .then(({ data }) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(data);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);

  if (failed) {
    return (
      <div className={`flex items-center justify-center bg-gray-100 text-xs text-gray-500 rounded-xl min-h-24 ${className}`}>
        Capture indisponible
      </div>
    );
  }
  if (!url) {
    return (
      <div className={`flex items-center justify-center bg-gray-100 text-xs text-gray-400 rounded-xl min-h-24 ${className}`}>
        Chargement…
      </div>
    );
  }
  return (
    <a href={url} target="_blank" rel="noreferrer" className="block">
      <img src={url} alt={alt} className={`rounded-xl border border-gray-100 object-cover max-h-72 ${className}`} />
    </a>
  );
}
