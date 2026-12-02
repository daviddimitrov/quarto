import { useEffect, useState } from "react";

import type { Api, DocumentItem } from "../api";
import { useAsync } from "../ui";

export function Documents({ api, month }: { api: Api; month: string }) {
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const { busy, error, run } = useAsync();

  useEffect(() => {
    void run(async () => setDocs(await api.documents()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const upload = (file: File) =>
    run(async () => {
      await api.upload(month, file);
      setDocs(await api.documents());
    });

  const forMonth = docs.filter((d) => d.key.startsWith(`entgelt/${month}/`));

  return (
    <>
      {error && <p className="error small">{error}</p>}
      <ul className="docs">
        {forMonth.length === 0 && <li className="muted">Für diesen Monat noch nichts abgelegt.</li>}
        {forMonth.map((d) => (
          <li key={d.key}>
            <i className="bi bi-file-earmark-pdf muted" />
            <a href={d.url} target="_blank" rel="noreferrer">
              {d.key.split("/").pop()}
            </a>
            <span className="mono muted">{Math.round(d.size / 1024)} KB</span>
          </li>
        ))}
      </ul>
      <label className="btn upload">
        <input
          type="file"
          accept="application/pdf"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
            e.target.value = "";
          }}
        />
        <i className="bi bi-upload" /> {busy ? "Lädt …" : "PDF hochladen"}
      </label>
    </>
  );
}
