import { describe, expect, it } from "vitest";

import {
  byName,
  categoryFor,
  einkaufRoute,
  emptyIngredient,
  formatQty,
  shortQty,
  ingredientForms,
  matchSuggestions,
  missingPortions,
  norm,
  parseQty,
  qtyStep,
  stepQty,
  largeUnit,
  parseQuick,
  cookedAgo,
  nextSwipe,
  plannedCount,
  recipeFromForm,
  stepsFromText,
  stepsText,
  cleanUrl,
  urlHost,
  routeHash,
  sectionsByCategory,
  storeChanges,
  storesFor,
  toggleStore,
  storeNames,
  articles,
  groupRecipes,
  scaleQty,
  totalPortions,
  withPortions,
} from "./logic";

describe("route", () => {
  it("reads views from the hash", () => {
    expect(einkaufRoute("#/einkauf")).toEqual({ view: "liste" });
    expect(einkaufRoute("#/einkauf/haushalt")).toEqual({ view: "haushalt" });
    expect(einkaufRoute("#/einkauf/einstellungen/anmeldung")).toEqual({ view: "einstellungen" });
    expect(einkaufRoute("#/einkauf/unbekannt")).toEqual({ view: "liste" });
    expect(einkaufRoute("#/einkauf/kochen/abc")).toEqual({ view: "kochen", id: "abc" });
    expect(einkaufRoute("#/einkauf/rezept")).toEqual({ view: "dinner" });
  });

  it("builds the hash", () => {
    expect(routeHash({ view: "liste" })).toBe("#/einkauf");
    expect(routeHash({ view: "lebensmittel" })).toBe("#/einkauf/lebensmittel");
    expect(routeHash({ view: "rezept", id: "neu" })).toBe("#/einkauf/rezept/neu");
    expect(einkaufRoute(routeHash({ view: "kochen", id: "a1b2" }))).toEqual({ view: "kochen", id: "a1b2" });
    expect(einkaufRoute("#/einkauf/kochen/..%2F..%2Ffinanzen")).toEqual({ view: "dinner" });
  });
});

describe("quantities", () => {
  it("formats amounts German style", () => {
    expect(formatQty(450, "g")).toBe("450 g");
    expect(formatQty(0.5, "l")).toBe("0,5 l");
    expect(formatQty(3)).toBe("3");
    expect(formatQty(2, "Dose")).toBe("2 Dosen");
    expect(formatQty(1, "Packung")).toBe("1 Packung");
    expect(formatQty(null, "g")).toBe("");
    expect(formatQty(undefined)).toBe("");
  });

  it("shortens amounts for the shopping list", () => {
    expect(shortQty(6, "Stück")).toBe("6×");
    expect(shortQty(3)).toBe("3×");
    expect(shortQty(1, "Stück")).toBe("");
    expect(shortQty(1, "TL")).toBe("1 TL");
    expect(shortQty(1.5, "kg")).toBe("1,5 kg");
    expect(shortQty(null)).toBe("");
  });

  it("parses amounts", () => {
    expect(parseQty("")).toBeNull();
    expect(parseQty(" 1,5 ")).toBe(1.5);
    expect(parseQty("2")).toBe(2);
    expect(parseQty("0")).toBeNaN();
    expect(parseQty("abc")).toBeNaN();
  });
});

describe("quick entry", () => {
  it.each([
    ["3 Eier", { name: "Eier", qty: 3, unit: "Stück" }],
    ["200 g Quark", { name: "Quark", qty: 200, unit: "g" }],
    ["200g Quark", { name: "Quark", qty: 200, unit: "g" }],
    ["Quark 200g", { name: "Quark", qty: 200, unit: "g" }],
    ["Milch 1,5 l", { name: "Milch", qty: 1.5, unit: "l" }],
    ["Eier 6", { name: "Eier", qty: 6, unit: "Stück" }],
    ["2 Dosen Tomaten passiert", { name: "Tomaten passiert", qty: 2, unit: "Dose" }],
    ["Klopapier 1 Packung", { name: "Klopapier", qty: 1, unit: "Packung" }],
    ["  Brot  ", { name: "Brot", qty: null, unit: "" }],
    ["rote Zwiebeln", { name: "rote Zwiebeln", qty: null, unit: "" }],
    ["3", { name: "3", qty: null, unit: "" }],
  ])("%s", (text, expected) => {
    expect(parseQuick(text)).toEqual(expected);
  });

  it("keeps unknown units in the name", () => {
    expect(parseQuick("2 Zentner Kartoffeln")).toEqual({ name: "Zentner Kartoffeln", qty: 2, unit: "Stück" });
  });
});

describe("suggestions", () => {
  const all = [
    { name: "Tomaten", unit: "Stück" },
    { name: "Passierte Tomaten", unit: "Dose" },
    { name: "Tomatenmark", unit: "EL" },
    { name: "Quark", unit: "g" },
    { name: "Crème fraîche", unit: "g" },
  ];

  it("finds singular and plural", () => {
    expect(matchSuggestions("tomate", all).map((s) => s.name)).toEqual(["Tomaten", "Tomatenmark", "Passierte Tomaten"]);
    expect(matchSuggestions("Tomaten", all)).toEqual([]);
  });

  it("ignores accents and short input", () => {
    expect(matchSuggestions("creme", all).map((s) => s.name)).toEqual(["Crème fraîche"]);
    expect(matchSuggestions("q", all)).toEqual([]);
    expect(matchSuggestions("zz", all)).toEqual([]);
  });

  it("limits the list", () => {
    expect(matchSuggestions("to", all, 1)).toHaveLength(1);
  });

  it("normalises names", () => {
    expect(norm("  Groß  Äpfel ")).toBe("gross apfel");
    expect([{ name: "Zucker" }, { name: "äpfel" }, { name: "Brot" }].sort(byName).map((x) => x.name)).toEqual(["äpfel", "Brot", "Zucker"]);
  });
});

describe("recipe form", () => {
  it("round-trips ingredients", () => {
    const rows = ingredientForms([{ name: "Milch", qty: 0.5, unit: "l" }, { name: "Salz" }]);
    expect(rows.map((r) => ({ name: r.name, qty: r.qty, unit: r.unit }))).toEqual([
      { name: "Milch", qty: "0,5", unit: "l" },
      { name: "Salz", qty: "", unit: "" },
    ]);
    expect(recipeFromForm(" Pfannkuchen ", [...rows, emptyIngredient()])).toEqual({
      name: "Pfannkuchen",
      ingredients: [
        { name: "Milch", qty: 0.5, unit: "l" },
        { name: "Salz", qty: null, unit: "" },
      ],
      url: "",
      steps: [],
    });
  });

  it("defaults to pieces and reports errors", () => {
    expect(recipeFromForm("Rührei", [{ ...emptyIngredient(), name: "Eier", qty: "3" }])).toEqual({
      name: "Rührei",
      ingredients: [{ name: "Eier", qty: 3, unit: "Stück" }],
      url: "",
      steps: [],
    });
    expect(recipeFromForm("Plätzchen", [], "", "", "", true)).toEqual({ name: "Plätzchen", ingredients: [], url: "", steps: [], noSwipe: true });
    expect(recipeFromForm(" ", [])).toBe("Name fehlt");
    expect(recipeFromForm("X", [{ ...emptyIngredient(), name: "Eier", qty: "drei" }])).toBe("Menge bei Eier ungültig");
    expect(emptyIngredient().key).not.toBe(emptyIngredient().key);
  });

  it("checks the recipe link", () => {
    expect(recipeFromForm("Lasagne", [], " https://www.chefkoch.de/rezepte/1/lasagne.html ")).toEqual({
      name: "Lasagne",
      ingredients: [],
      url: "https://www.chefkoch.de/rezepte/1/lasagne.html",
      steps: [],
    });
    expect(cleanUrl("chefkoch.de/rezepte/1")).toBe("https://chefkoch.de/rezepte/1");
    expect(cleanUrl("  ")).toBe("");
    expect(cleanUrl("javascript:alert(1)")).toBeNull();
    expect(cleanUrl("Lasagne von Oma")).toBeNull();
    expect(cleanUrl("https://localhost")).toBeNull();
    expect(cleanUrl(`https://a.de/${"x".repeat(2000)}`)).toBeNull();
    expect(recipeFromForm("X", [], "ftp://a.de")).toBe("Link ungültig");
    expect(urlHost("https://www.chefkoch.de/rezepte/1")).toBe("chefkoch.de");
    expect(urlHost("kaputt")).toBe("");
  });

  it("reads steps one per line", () => {
    expect(stepsText(["Anbraten", "Köcheln"])).toBe("Anbraten\nKöcheln");
    expect(stepsText(undefined)).toBe("");
    expect(stepsFromText(" Zwiebeln  anbraten \n\n Köcheln\n")).toEqual(["Zwiebeln anbraten", "Köcheln"]);
    expect(recipeFromForm("Dal", [], "", "Waschen\nKochen")).toMatchObject({ steps: ["Waschen", "Kochen"] });
    expect(recipeFromForm("Dal", [], "", Array(41).fill("x").join("\n"))).toBe("Höchstens 40 Schritte");
    expect(recipeFromForm("Dal", [], "", "x".repeat(1001))).toBe("Ein Schritt ist zu lang (höchstens 1000 Zeichen)");
  });

  it("counts planned meals", () => {
    expect(plannedCount([{ recipe: "a" }, { recipe: "b" }, { recipe: "a" }])).toEqual({ a: 2, b: 1 });
  });
});

describe("essen-swipe", () => {
  const rs = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("zeigt weder eingeplante noch übersprungene", () => {
    expect(nextSwipe(rs, { a: 1 }, ["b"])).toEqual({ id: "c" });
    expect(nextSwipe(rs, { a: 1 }, ["b", "c"])).toBeNull();
    expect(nextSwipe(rs, {}, [], () => 0.99)).toEqual({ id: "c" });
    expect(nextSwipe([{ id: "a", noSwipe: true }], {}, [])).toBeNull();
  });
});

describe("groupRecipes", () => {
  it("groups by category order, unknown and missing under Sonstiges last", () => {
    const groups = [
      { id: "sonstiges", name: "Sonstiges" },
      { id: "suppe", name: "Suppen" },
      { id: "salat", name: "Salate" },
    ];
    const recipes: { id: string; group?: string }[] = [{ id: "a", group: "suppe" }, { id: "b" }, { id: "c", group: "weg" }];
    expect(groupRecipes(recipes, groups)).toEqual([
      { id: "suppe", name: "Suppen", recipes: [recipes[0]] },
      { id: "sonstiges", name: "Sonstiges", recipes: [recipes[1], recipes[2]] },
    ]);
    expect(groupRecipes(recipes.slice(1, 2), [])).toEqual([{ id: "sonstiges", name: "Sonstiges", recipes: [{ id: "b" }] }]);
  });
});

describe("categories", () => {
  const categories = [
    { key: "obst-gemuese", label: "Obst & Gemüse" },
    { key: "kuehlregal", label: "Milch, Käse & Eier" },
    { key: "sonstiges", label: "Sonstiges" },
  ];

  it("groups in store order, alphabetical inside, empty ones left out", () => {
    const items = [
      { name: "Quark", category: "kuehlregal" },
      { name: "Bananen", category: "obst-gemuese" },
      { name: "Äpfel", category: "obst-gemuese" },
      { name: "Band", category: "sonstiges" },
    ];
    expect(sectionsByCategory(items, categories).map((s) => [s.label, s.items.map((i) => i.name)])).toEqual([
      ["Obst & Gemüse", ["Äpfel", "Bananen"]],
      ["Milch, Käse & Eier", ["Quark"]],
      ["Sonstiges", ["Band"]],
    ]);
  });

  it("puts unknown or missing categories under Sonstiges, also without a category list", () => {
    const items = [{ name: "Milch" }, { name: "Band", category: "garten" }];
    expect(sectionsByCategory(items, [])).toEqual([{ key: "sonstiges", label: "Sonstiges", items: [{ name: "Band", category: "garten" }, { name: "Milch" }] }]);
  });

  it("finds the category of a known name", () => {
    const suggestions = [{ name: "Äpfel", unit: "Stück", category: "obst-gemuese" }];
    expect(categoryFor("äpfel ", suggestions)).toBe("obst-gemuese");
    expect(categoryFor("Neu", suggestions)).toBe("sonstiges");
  });
});

describe("stepQty", () => {
  it("steps in sensible units and snaps odd amounts", () => {
    expect(qtyStep("g")).toBe(50);
    expect(qtyStep("l")).toBe(0.1);
    expect(qtyStep("Stück")).toBe(1);
    expect(stepQty(500, "g", -1)).toBe(450);
    expect(stepQty(330, "g", -1)).toBe(300);
    expect(stepQty(330, "g", 1)).toBe(350);
    expect(stepQty(30, "g", -1)).toBe(0);
    expect(stepQty(0.75, "kg", -1)).toBe(0.7);
    expect(stepQty(0.3, "l", -1)).toBe(0.2);
    expect(stepQty(3, "Stück", -1)).toBe(2);
    expect(stepQty(1, "", -1)).toBe(0);
    expect(stepQty(0, "Dose", -1)).toBe(0);
    expect(stepQty(null, "Dose", 1)).toBe(1);
    expect(largeUnit("g")).toBe("kg");
    expect(largeUnit("ml")).toBe("l");
    expect(largeUnit("EL")).toBe("EL");
  });
});

describe("cookedAgo", () => {
  const now = new Date(2026, 11, 20);
  it("formuliert Abstand", () => {
    expect(cookedAgo(undefined, now)).toBe("noch nie gekocht");
    expect(cookedAgo("2026-12-20", now)).toBe("heute gekocht");
    expect(cookedAgo("2026-12-19", now)).toBe("gestern gekocht");
    expect(cookedAgo("2026-12-15", now)).toBe("vor 5 Tagen gekocht");
    expect(cookedAgo("2026-11-29", now)).toBe("vor 3 Wochen gekocht");
    expect(cookedAgo("2026-07-01", now)).toBe("vor 5 Monaten gekocht");
  });
});

describe("stores", () => {
  const known = [{ name: "Zahnpasta", unit: "", stores: ["rossmann", "dm"] }, { name: "Brot", unit: "" }, { name: "Alt", unit: "", stores: [""] }];
  const stores = [{ id: "rossmann", name: "Rossmann" }, { id: "dm", name: "dm" }];

  it("finds the stores of an article and only sends changes", () => {
    expect(["zahnpasta ", "Brot", "Neu", "Alt"].map((n) => storesFor(n, known))).toEqual([["rossmann", "dm"], [], [], []]);
    const rows = [{ name: "Zahnpasta", stores: ["dm", "rossmann"] }, { name: "Brot" }, { name: " ", stores: ["dm"] }, { name: "Neu", stores: [] }, { name: "Brot ", stores: ["dm"] }];
    expect(storeChanges(rows, known)).toEqual([{ name: "Brot", stores: ["dm"] }]);
  });

  it("toggles stores", () => {
    expect(toggleStore([], "dm")).toEqual(["dm"]);
    expect(toggleStore(["dm"], "rossmann")).toEqual(["dm", "rossmann"]);
    expect(toggleStore(["dm"], "dm")).toEqual([]);
  });

  it("names stores in their fixed order and skips deleted ones", () => {
    expect(storeNames(["dm", "weg", "rossmann"], stores)).toEqual(["Rossmann", "dm"]);
  });

  it("collects all articles with their origin", () => {
    const suggestions = [{ name: "Milch", unit: "l" }, { name: "Kerzen", unit: "" }];
    const staples = [{ list: "lebensmittel" as const, name: "milch" }];
    const recipes = [{ name: "Waffeln", ingredients: [{ name: "Milch" }] }, { name: "Crêpes", ingredients: [{ name: "Milch" }] }];
    expect(articles({ suggestions, staples, recipes }).map((a) => [a.name, a.sources, a.origin])).toEqual([
      ["Milch", ["lebensmittel", "rezept"], "Lebensmittel, Waffeln, Crêpes"],
      ["Kerzen", [], ""],
    ]);
    const many = ["A", "B", "C"].map((name) => ({ name, ingredients: [{ name: "Milch" }] }));
    expect(articles({ suggestions, staples, recipes: many })[0].origin).toBe("Lebensmittel, 3 Rezepte");
  });

  it("knows the pages of a store", () => {
    const pages = ["laeden", "laeden/dm", "laeden/dm/artikel", "liste/dm", "liste/dm/hier"].map((p) => `#/einkauf/${p}`);
    expect(pages.map((p) => routeHash(einkaufRoute(p)))).toEqual(pages);
    expect(einkaufRoute("#/einkauf/laeden/..%2f/artikel")).toEqual({ view: "laeden" });
    expect(einkaufRoute("#/einkauf/liste")).toEqual({ view: "liste" });
    expect(einkaufRoute("#/einkauf/unsinn/dm")).toEqual({ view: "liste" });
    expect(einkaufRoute("#/einkauf/laeden/dm/x")).toEqual({ view: "laeden", id: "dm" });
  });

  it("converts amounts to other portions like the server", () => {
    // Gleiche Fälle wie test_scale_qty im Einkauf-Backend
    const cases: [number | null, string, number, number | null][] = [
      [200, "g", 6, 300],
      [250, "g", 3, 188],
      [7, "g", 2, 3.5],
      [1, "Stück", 6, 1.5],
      [1, "TL", 3, 0.75],
      [1, "Prise", 1, 0.25],
      [0.5, "l", 6, 0.75],
      [null, "", 8, null],
      [3, "Stück", 4, 3],
    ];
    for (const [qty, unit, portions, expected] of cases) expect(scaleQty(qty, unit, portions, 4)).toBe(expected);
    expect(scaleQty(3, "Stück", 8, undefined)).toBe(3);
  });

  it("adds up portions and finds recipes without them", () => {
    expect(totalPortions([{ portions: 4 }, {}], 4)).toBe(8);
    expect(totalPortions([{ portions: 4 }, {}], undefined)).toBeNull();
    expect(totalPortions([], 4)).toBeNull();
    const pizza = { id: "p", cooked: "2026-12-01", name: "Pizza", noSwipe: true, ingredients: [{ name: "Mehl", qty: 500, unit: "g" }, { name: "Salz" }] };
    expect(missingPortions([pizza, { ...pizza, portions: 2 }, { ingredients: [{ name: "Salz" }] }])).toEqual([pizza]);
    expect(withPortions(pizza, 4)).toEqual({ name: "Pizza", noSwipe: true, portions: 4, ingredients: [{ name: "Mehl", qty: 500, unit: "g" }, { name: "Salz", qty: null, unit: "" }] });
  });

  it("reads portions from the recipe form", () => {
    const form = (portions: string) => recipeFromForm("Pizza", [], "", "", "", false, portions);
    expect(form(" 4 ")).toMatchObject({ portions: 4 });
    expect(form("")).not.toHaveProperty("portions");
    for (const bad of ["vier", "2,5", "-1", "100"]) expect(form(bad)).toBe("Portionen ungültig");
  });
});
