import { useCallback, useEffect, useState } from "react";

import type { Api, Contract } from "../api";
import { eur } from "../format";
import { PageHead, useAsync } from "../ui";
import { ContractsEditor } from "./ContractsEditor";

/** Verträge, Abos und Sparraten jederzeit bearbeiten, unabhängig vom Monatsabschluss. */
export function ContractsTab({ api }: { api: Api }) {
  const [contracts, setContracts] = useState<Contract[] | null>(null);
  const [income, setIncome] = useState(0);
  const [fixed, setFixed] = useState(0);
  const [endingSoon, setEndingSoon] = useState<string[]>([]);
  const { error, run } = useAsync();

  const reload = useCallback(async () => {
    const [state, overview] = await Promise.all([api.state(), api.overview()]);
    setContracts(state.contracts);
    setIncome(overview.income_total);
    setFixed(overview.fixed_costs);
    setEndingSoon(overview.ending_soon.map((c) => c.id));
  }, [api]);

  useEffect(() => {
    void run(reload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);

  return (
    <>
      <PageHead title="Verträge" meta={contracts ? `Fixkosten ${eur(fixed, true)} / Monat` : undefined} />
      {!contracts ? (
        <p className={error ? "error" : "loading"}>{error ?? "Lade …"}</p>
      ) : (
        <ContractsEditor api={api} contracts={contracts} incomeTotal={income} endingSoon={endingSoon} onChange={reload} />
      )}
    </>
  );
}
