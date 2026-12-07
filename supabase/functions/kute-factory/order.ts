// Turns one saved suit (a row of public.orders) into the factory's
// saveOrder body (Kute Tailor Open API, POST /order/saveOrder).
//
// Most choices carry their factory code in catalog.js (`factoryCode`, a
// comma-separated list when one choice needs more than one code); the
// catalog is loaded from the live site, so a code added there is used here
// without another deploy. Choices whose code depends on more than one step
// (sleeve cuff, lining, threads, felt, buttons) and the codes every order
// needs are set below.
//
// Pure: no network or database, so it can be tested on its own.

type Row = Record<string, unknown>;
type Allowance = { depth: number; seat: number; thigh: number };
type Option = { name: string; factoryCode?: string; factoryManual?: string; noFactoryCode?: boolean; matchesFabric?: boolean; options?: Option[]; allowances?: Record<string, Allowance> };
type Category = { column: string; options?: Option[]; pleatDepthCode?: string; colorFamilies?: { options?: Option[] }[]; patternTypes?: { colorFamilies?: { options?: Option[] }[] }[] };
export type Catalog = Record<string, Category>;
// Embroidery fonts and colors from public.factory_codes (list "embroideries").
export type EmbCodes = { fonts: { code: string; name: string }[]; colors: { code: string; name: string }[] };
// The factory's allowed range (cm) for each measurement position, from
// public.factory_codes (lists "bodyMeasurements" / "finishedMeasurements").
export type SizeRanges = Record<string, { name: string; min: number; max: number }>;

export type BuildInput = {
  row: Row;
  jacket: Catalog;
  pants: Catalog;
  vest?: Catalog;
  emb: { MXF?: EmbCodes; MXK?: EmbCodes };
  // For the measurement type of this suit (body or finished).
  ranges?: { MXF?: SizeRanges; MXK?: SizeRanges; MMJ?: SizeRanges };
  height: number;
  heightUnit: "cm" | "in";
  weight: number;
  weightUnit: "kg" | "lb";
  orderNo?: string; // the factory's number, to update a draft already there
};

export type BuildResult = {
  body: Record<string, unknown>;
  // Things the admin should know before saving; `blocking` ones stop the send.
  warnings: string[];
  blocking: string[];
};

// Codes every jacket gets: no sweat pad, no inner pick stitch, bartack,
// standard shoulder pad, sleeve slit in fabric.
const JACKET_FIXED = ["074G", "0850", "0861", "060K", "AAQD"];
// Every pair of trousers: unlined, no back crotch lining, fish-mouth fly,
// nylon zip, standard inner waistband.
const PANTS_FIXED = ["3500", "3514", "3400", "3420", "3430"];

// Waist adjuster codes whose buckle goes with the code, and the buckle sent:
// the factory's silver pant adjustment buckle (STYLISH BUTTON catalog,
// Daniel's pick 2026-10-25).
const BUCKLE_CODES = new Set(["3352", "33TG"]);
const BUCKLE = "QZMAB01-2";

// Fabrics the factory calls thick: belt loops are refused there without
// hand-felled waistband 345M, so these get No Belt Loops (Daniel, Avi's
// Navy Flannel DWNYP2611004, 2026-11-16; the designer hides loops on them
// too). Add a fabric here and in catalog.js beltLoops when Place Order
// says it is thick.
export const THICK_FABRICS = new Set(["DBV5314", "DBV5315", "DBV5316", "DBV5319"]);
const BELT_LOOP_CODES = new Set(["3330", "3332", "333E", "3331"]);
const NO_BELT_LOOPS = "3329";

// Steps handled by hand below rather than by the catalog's own codes.
const JACKET_BY_HAND = new Set(["facing", "monogram", "monogramFont", "sleevecuffstyle", "cuffbuttons", "lining", "feltundercollar", "feltColor", "buttoncolor", "threadColor", "buttonholeThreadColor", "frontButtonholeThreadColor", "buttonholeColorPlacement", "lapelButtonholeStyle", "monogramThreadColor", "fabric"]);
const PANTS_BY_HAND = new Set(["monogram", "monogramFont", "monogramThreadColor", "threadColor", "fabric"]);

const CUFF_BUTTON_CODES: Record<string, string> = {
  "3 Flat Button": "0624",
  "4 Flat Button": "0621",
  "5 Flat Button": "0627",
  "4 Overlap Button": "0622",
  "5 Overlap Button": "0628",
  "6 Overlap Button": "062Z",
  "4 Slant Button": "0621",
  "5 Slant Button": "0627",
  "4 Slant Overlap Button": "0622",
  "5 Slant Overlap Button": "0628",
  "6 Slant Overlap Button": "062Z",
  "Button Less Sleeve (4 Buttons)": "0626",
};

// Monogram spots on the site -> the factory's embroidery position.
const JACKET_EMB_POSITIONS: Record<string, string> = {
  "On Left Inside Pocket": "936", // on the fabric (Daniel 2026-11-02; was 937 lining)
  "On Right Inside Pocket": "938", // on the fabric (was 939 lining)
  "On Right Inside Pocket, Monogram On Satin": "549,0873", // name label, 2cm above left inner pocket
  "Monogram On Middle Under Collar": "550",
};
const PANTS_EMB_POSITIONS: Record<string, string> = {
  "Monogram Inside Left Waist": "1046,3652",
  "Monogram On Left Back Pocket": "2726",
};
const NO_MONOGRAM = "No Monogram Need";

// Body measurements (the customer's own, cm) -> the factory's body
// measurement positions; the factory adds the allowance for the fit.
const JACKET_BODY: [string, string][] = [
  ["body_neck", "1"], ["body_chest", "2"], ["body_stomach", "3"], ["body_seat", "5"], ["body_bicep", "8"],
  ["body_shoulder", "11"], ["body_sleeve", "13"], ["body_sleeve", "14"], ["body_nape_waist", "18"],
  ["body_back_length", "15"], ["body_front_waist", "19"],
];
const PANTS_BODY: [string, string][] = [
  ["body_waist", "4"], ["body_seat", "5"], ["body_thigh", "6"], ["body_u_rise", "7"], ["body_back_waist_h", "21"],
  ["body_front_waist_h", "20"], ["body_outseam", "16"], ["body_outseam", "17"],
];
// The fits offered on the site (BODY_FITS in catalog.js) -> factory fit codes.
const FIT_CODES: Record<string, number> = { Slim: 1, Regular: 2, Loose: 3 };

// The vest (Men Vest, MMJ). Body: the factory's required vest positions
// come from the jacket and trouser body fields; the vest length is the
// finished length (position 27). Finished: chest, stomach, back length.
const VEST_BODY: [string, string][] = [
  ["body_neck", "1"], ["body_chest", "2"], ["body_stomach", "3"], ["body_nape_waist", "18"], ["body_front_waist", "19"],
  ["body_front_waist_h", "20"], ["body_back_waist_h", "21"], ["body_vest_length", "27"],
];
const VEST_SIZES: [string, string][] = [["vest_chest", "MJ01"], ["vest_stomach", "MJ02"], ["vest_length", "MJ04"]];
// A missing vest size comes from the jacket's (same rule as VEST_FROM_JACKET
// in catalog.js; Daniel 2026-11-29: autofill the vest from the full
// measurements). A size the customer gave is never changed.
const VEST_FROM_JACKET: [string, string, number][] = [
  ["vest_chest", "chest", -6], ["vest_stomach", "stomach", 1], ["vest_length", "back_jacket", -13], ["body_vest_length", "body_back_length", -13],
];
function withVestFromJacket(row: Row): Row {
  const out: Row = { ...row };
  for (const [vest, jacket, diff] of VEST_FROM_JACKET) {
    if (Number(out[vest]) > 0) continue;
    const j = Number(out[jacket]);
    if (j > 0 && isFinite(j)) out[vest] = Math.round((j + diff) * 2) / 2;
  }
  return out;
}
// Steps handled by hand below (lining, buttons, thread, fabric) or that
// only exist on the site (Add a Vest).
const VEST_BY_HAND = new Set(["addVest", "fabric", "lining", "buttoncolor", "threadColor"]);

// Finished measurements (cm) -> the factory's measurement position codes.
const JACKET_SIZES: [string, string][] = [
  ["chest", "XF01"], ["stomach", "XF02"], ["bicep", "XF04"], ["sleeve_length", "XF05"], ["sleeve_length", "XF06"],
  ["back_jacket", "XF07"], ["shoulder", "XF08"], ["front_jacket", "XF11"], ["wrist", "XF12"],
];
// Positions the factory doesn't require that the site no longer asks for
// (front length), so a missing one is no warning.
const OPTIONAL_SIZES = new Set(["XF11", "27"]);
const PANTS_SIZES: [string, string][] = [
  ["waist", "XK01"], ["hips", "XK02"], ["thigh", "XK03"], ["crotch", "XK04"], ["leg_length", "XK05"], ["leg_length", "XK06"],
  ["knee", "XK08"], ["cuff", "XK07"],
];

const s = (v: unknown) => (v === undefined || v === null ? "" : String(v).trim());

function allOptions(cat: Category): Option[] {
  const out: Option[] = [...(cat.options || [])];
  (cat.colorFamilies || []).forEach((f) => out.push(...(f.options || [])));
  (cat.patternTypes || []).forEach((p) => (p.colorFamilies || []).forEach((f) => out.push(...(f.options || []))));
  return out;
}

function findOption(cat: Category | undefined, value: string): Option | undefined {
  return cat ? allOptions(cat).find((o) => o.name === value) : undefined;
}

// Is this a "match the fabric" choice (or nothing chosen)?
function matched(cat: Category | undefined, value: string): boolean {
  if (!value) return true;
  const o = findOption(cat, value);
  return !!(o && o.matchesFabric);
}

// Codes from the catalog for every step not handled by hand.
function catalogCodes(cat: Catalog, row: Row, skip: Set<string>, label: string, warnings: string[]): string[] {
  const codes: string[] = [];
  for (const [key, c] of Object.entries(cat)) {
    if (skip.has(key)) continue;
    const value = s(row[c.column]);
    if (!value) continue;
    const opts = allOptions(c);
    if (!opts.some((o) => o.factoryCode)) continue;
    const o = opts.find((x) => x.name === value);
    if (o && o.noFactoryCode) continue; // the factory's "No" with no code (e.g. vest stitching)
    // Sent with its nearest code, plus a reminder to add the rest by hand.
    if (o && o.factoryManual) warnings.push(label + ": \"" + value + "\" has no factory code; after the last save here, add the " + o.factoryManual + " by hand on the factory site and place the order there.");
    if (o && o.factoryCode) codes.push(...o.factoryCode.split(",").map((x) => x.trim()).filter(Boolean));
    else warnings.push(label + ": no factory code for \"" + value + "\" (" + key + "); set it on the factory site.");
  }
  return codes;
}

// "3701" (site monogram thread) -> the factory color whose name starts "3701#".
function embColor(codes: EmbCodes | undefined, site: string): string {
  if (!codes || !site) return "";
  const hit = codes.colors.find((c) => s(c.name).split("#")[0].trim() === site);
  return hit ? s(hit.code) : "";
}

// Site font (saved by name, e.g. "Calligraphy", with factoryCode "RC01" in
// catalog.js) -> the factory font named "RC01 ...".
function embFont(codes: EmbCodes | undefined, fontCat: Category | undefined, site: string): string {
  if (!codes || !site) return "";
  const rc = findOption(fontCat, site)?.factoryCode || site;
  const hit = codes.fonts.find((f) => s(f.name).split(" ")[0] === rc);
  return hit ? s(hit.code) : "";
}

function sizes(row: Row, list: [string, string][], label: string, warnings: string[], ranges?: SizeRanges) {
  const out: { positionEcode: string; size: number }[] = [];
  for (const [col, code] of list) {
    const n = Number(row[col]);
    if (row[col] === null || row[col] === undefined || row[col] === "" || !isFinite(n) || n <= 0) {
      if (!OPTIONAL_SIZES.has(code) && !out.some((x) => x.positionEcode === code)) warnings.push(label + ": no " + col.replace(/_/g, " ") + " measurement.");
      continue;
    }
    const size = Math.round(n * 10) / 10;
    // The factory refuses a size outside its range, so say which one now.
    const r = ranges && ranges[code];
    if (r && (size < r.min || size > r.max)) {
      const msg = label + ": " + col.replace(/^body_/, "").replace(/_h$/, "_height").replace(/_/g, " ") + " is " + size + " cm, outside the factory's " +
        r.min + " to " + r.max + " cm for " + r.name.replace(/\s*\((L|R)\)\s*$/i, "") + ". Check it was entered in cm.";
      if (!warnings.includes(msg)) warnings.push(msg);
    }
    out.push({ positionEcode: code, size });
  }
  return out;
}

// The row with the pleat allowance added to the finished seat (hips) and thigh.
function withAllowance(row: Row, a: Allowance): Row {
  const out: Row = { ...row };
  const add = (col: string, cm: number) => {
    const n = Number(row[col]);
    if (row[col] !== null && row[col] !== undefined && row[col] !== "" && isFinite(n) && n > 0) out[col] = n + cm;
  };
  add("hips", a.seat);
  add("thigh", a.thigh);
  return out;
}

function monogram(
  row: Row, label: string, placementCol: string, textCol: string, fontCol: string, colorCol: string,
  positions: Record<string, string>, codes: EmbCodes | undefined, fontCat: Category | undefined, warnings: string[], notes: string[],
) {
  const placement = s(row[placementCol]);
  if (!placement || placement === NO_MONOGRAM) return [];
  const text = s(row[textCol]);
  const font = s(row[fontCol]);
  const color = s(row[colorCol]);
  const where = positions[placement];
  const note = label + " monogram \"" + (text || "?") + "\" at " + placement + (font ? ", font " + font : "") + (color ? ", thread " + color : "") + ".";
  if (!text) {
    warnings.push(label + " monogram: the text wasn't saved with this order; add it on the factory site.");
    notes.push(note);
    return [];
  }
  if (!where) {
    warnings.push(label + " monogram: the factory has no spot for \"" + placement + "\"; it's in the remarks, check it on the factory site.");
    notes.push(note);
    return [];
  }
  const emb: Record<string, string> = { content: text, embPositionCode: where };
  const colorCode = embColor(codes, color);
  const fontCode = embFont(codes, fontCat, font);
  if (colorCode) emb.colorCode = colorCode;
  else if (color) warnings.push(label + " monogram: no factory color for thread " + color + ".");
  if (fontCode) emb.fontCode = fontCode;
  else if (font) warnings.push(label + " monogram: no factory font for " + font + ".");
  return [emb];
}

function splitName(full: string) {
  const parts = full.split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { first: parts[0] || "Customer", last: parts[0] || "Customer" };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}

// The factory's fabric number: the site stores "26SU218.DBV3529", the
// factory's number is the part after the dot. Pants on their own use the
// pants fabric; a vest on its own saves its fabric as the order's fabric.
function factoryFabric(row: Row, hasJacket: boolean): string {
  const v = hasJacket || s(row.suit_type) === "vest_only" ? s(row.fabric) : s(row.pants_fabric) || s(row.fabric);
  return v.includes(".") ? v.split(".").pop() || "" : v;
}

export function buildFactoryOrder(input: BuildInput): BuildResult {
  const { row, jacket, pants, emb } = input;
  const warnings: string[] = [];
  const blocking: string[] = [];
  const notes: string[] = [];
  // Jacket only, pants only, both (a suit), a 3-piece suit (suit + vest)
  // or a vest on its own.
  const vestOnly = s(row.suit_type) === "vest_only";
  const hasJacket = s(row.suit_type) !== "pants_only" && !vestOnly;
  const hasPants = s(row.suit_type) !== "jacket_only" && !vestOnly;
  const isSuit = hasJacket && hasPants;
  const vestCols = row.vest && typeof row.vest === "object" ? (row.vest as Row) : null;
  const hasVest = !!vestCols && (vestOnly || s(row.suit_type) === "three_piece");
  const bodyMode = s(row.measure_type) === "body";
  const fit = (v: unknown) => FIT_CODES[s(v)] || FIT_CODES.Regular;

  const details: Record<string, unknown>[] = [];
  const button = s(row.button_color);

  // ---- Jacket ----
  if (hasJacket) {
    // Extra Pen Pockets (combination 080X, an upright pen slot on the facing
    // by the lapel) was dropped 2026-12-03 (Daniel); an older order that
    // still has it gets the standard inside pockets.
    const penSlot = s(row.inside_pocket_style) === "Combination Inner Pocket";
    const jc = catalogCodes(jacket, penSlot ? { ...row, inside_pocket_style: "" } : row, JACKET_BY_HAND, "Jacket", warnings);
    if (penSlot) jc.push("0801");
    // The inner pocket bartack conflicts with no inner pockets at the factory.
    const noInnerPockets = s(row.inside_pocket_style) === "No Inner Pockets";
    jc.push(...JACKET_FIXED.filter((c) => !(c === "0861" && noInnerPockets)));
    // Orders from before the pick stitching step: no pick stitch.
    if (!s(row.jacket_pick_stitch)) jc.push("0570");

    // Lining style and facing.
    const facing = s(row.facing_style);
    if (facing === "No Lining Construction") {
      // No lining with piping, unconstructed, no body or sleeve lining and
      // no facing code: our account has no inner facing F (0866/0706, "You
      // do not have a specified process") and AAWY conflicts with facings
      // A (0701) and Italian (0791) (test drafts, 2026-11-09).
      jc.push("AAWY");
      if (s(row.jacket_construction) !== "Unconstructed") {
        for (const c of ["00C1", "000A"]) { const i = jc.indexOf(c); if (i !== -1) jc.splice(i, 1); }
        if (jc.indexOf("00D1") === -1) jc.push("00D1");
        warnings.push("Unlined jacket: sent as Unconstructed, the only canvas the factory allows without lining.");
      }
    } else if (facing === "Half Lining W/ Fabric Facing") {
      jc.push("AA2Y", "0701");
    } else {
      // Full lining is the factory's default: only facing B is sent. Its
      // lining style code AAQL saves, but placing the order then fails with
      // "Combination split code failed! Failed process code: Full(AAQL)"
      // (Daniel, 2026-10-25).
      jc.push("0702");
    }

    // Body lining, and sleeve lining matching it.
    if (facing !== "No Lining Construction") {
      const lining = s(row.jacket_lining);
      if (matched(jacket.lining, lining)) jc.push("0711");
      else if (lining === "Customer's Own Photo") {
        warnings.push("Lining: the customer sent their own lining photo; pick the lining on the factory site.");
        notes.push("Lining: customer's own (photo on the order).");
      } else jc.push("0714:" + lining);
      jc.push("0721");
    }

    // Sleeve cuff: working or imitation slit, straight or slanted buttonholes,
    // and how many buttons.
    const cuffStyle = s(row.sleeve_cuff_style);
    const cuffButtons = s(row.sleeve_cuff_buttons);
    const slant = /slant/i.test(cuffButtons);
    if (cuffStyle) {
      const working = /^Working/.test(cuffStyle);
      jc.push(working ? "AAAJ" : "AAAI");
      jc.push(working ? (slant ? "AAAQ" : "AAAP") : (slant ? "AAAN" : "AAAM"));
    }
    if (cuffButtons) {
      const code = CUFF_BUTTON_CODES[cuffButtons];
      if (code) jc.push(code);
      else warnings.push("Jacket: no factory code for cuff buttons \"" + cuffButtons + "\".");
    }

    // Button sewing thread.
    const thread = s(row.jacket_thread_color);
    jc.push(matched(jacket.threadColor, thread) ? "064C" : "064D:" + thread);

    // Handmade lapel buttonhole style (2026-11-03): its factory add-on code
    // goes next to the hole position code. Machine Sewn (or no value, older
    // orders) sends nothing; no lapel buttonhole means no style.
    const holeStyle = s(row.jacket_lapel_buttonhole_style);
    if (holeStyle && holeStyle !== "Machine Sewn" && s(row.lapel_buttonhole) !== "No Lapel Buttonhole") {
      const o = findOption(jacket.lapelButtonholeStyle, holeStyle);
      if (o && o.factoryCode) jc.push(o.factoryCode);
      else warnings.push("Jacket: no factory code for lapel buttonhole style \"" + holeStyle + "\"; set it on the factory site.");
    }

    // Buttonhole thread: lapel, and front + sleeve. The front/sleeve color
    // can go on the front and all sleeve buttonholes (no placement saved =
    // orders from before that step), the sleeves only, or only the bottom
    // sleeve buttonhole (nearest the cuff edge = factory 1st, 0921), or only
    // the top front buttonhole (factory "Front first buttonhole thread",
    // 06M0, from Daniel's factory screenshot 2026-11-01).
    const lapelHole = s(row.jacket_buttonhole_thread_color);
    const frontHole = s(row.jacket_front_buttonhole_thread_color);
    const holePlace = s(row.jacket_buttonhole_color_placement) || "Front & Sleeves";
    const lapelMatched = matched(jacket.buttonholeThreadColor, lapelHole);
    const frontMatched = matched(jacket.frontButtonholeThreadColor, frontHole);
    if (lapelMatched && frontMatched) jc.push("064A");
    else if (!lapelMatched && !frontMatched && lapelHole === frontHole && holePlace === "Front & Sleeves") jc.push("064B:" + lapelHole);
    else {
      if (!lapelMatched) jc.push("05A3:" + lapelHole);
      if (!frontMatched) {
        if (holePlace === "Sleeves Only") jc.push("06C2:" + frontHole);
        else if (holePlace === "Bottom Sleeve Buttonhole") jc.push("0921:" + frontHole);
        else if (holePlace === "Top Front Buttonhole") jc.push("06M0:" + frontHole);
        else {
          if (holePlace !== "Front & Sleeves") warnings.push("Jacket: unknown buttonhole color placement \"" + holePlace + "\"; sent as front & sleeves.");
          jc.push("06M2:" + frontHole, "06C2:" + frontHole);
        }
      }
    }

    // Felt under collar.
    const felt = s(row.felt_under_collar);
    if (felt === "Customer-Appointed Felt") {
      const color = s(row.felt_color);
      if (color) jc.push("0672:" + color);
      else warnings.push("Felt: the customer chose their own felt but the color wasn't saved; pick it on the factory site.");
    } else jc.push("0671");

    // Buttons.
    if (button && !matched(jacket.buttoncolor, button)) jc.push("0638:" + button);
    // No button named = the factory's own "Match fabric" button choice (it
    // has no code of its own), so no note (Daniel 2026-11-16: no notes).

    const jacketEmbs = monogram(row, "Jacket", "jacket_monogram_placement", "jacket_monogram_text", "jacket_monogram_font",
      "jacket_monogram_thread_color", JACKET_EMB_POSITIONS, emb.MXF, jacket.monogramFont, warnings, notes);

    details.push({
      categoryCode: "MXF",
      crafts: [...new Set(jc)].join(","),
      orderSizes: sizes(row, bodyMode ? JACKET_BODY : JACKET_SIZES, "Jacket", warnings, input.ranges?.MXF),
      orderEmbs: jacketEmbs,
      ...(bodyMode ? { versionStyle: fit(row.jacket_fit) } : {}),
    });
  }

  // ---- Trousers ----
  if (hasPants) {
    const pc = catalogCodes(pants, row, PANTS_BY_HAND, "Trousers", warnings);
    pc.push(...PANTS_FIXED);
    // Pants on their own: the factory needs a trousers canvas code ("The
    // canvas craft cannot be empty", Dovid's pants, 2026-12-04). In a suit
    // the jacket's canvas covers it; trousers have no canvas, so send Fused.
    if (!hasJacket) pc.push("00C1");
    // The buckle waist adjusters need the buckle written with the code, or
    // the factory refuses the order ("please fill in the content specified
    // by craft<3352>").
    const buckle = pc.findIndex((c) => BUCKLE_CODES.has(c));
    if (buckle !== -1) pc[buckle] += ":" + BUCKLE;
    // Thick fabric: the factory refuses regular and 2.0 cm belt loops
    // unless hand-felled waistband 345M is added; Daniel chose no belt
    // loops instead (DWNYP2611004, 2026-11-16). Older designs that still
    // have loops on a thick fabric go as No Belt Loops.
    if (THICK_FABRICS.has(factoryFabric(row, hasJacket))) {
      const loops = pc.findIndex((c) => BELT_LOOP_CODES.has(c));
      if (loops !== -1) pc[loops] = NO_BELT_LOOPS;
    }
    if (!s(row.pants_pick_stitch)) pc.push("31A6");
    // Pleat depth, and the factory's seat/thigh allowance for it: finished
    // measurements are for flat-front trousers, so a pleated pair needs the
    // allowance added (body measurements: the factory adds its own).
    const pleat = s(row.front_pleat);
    let pleatAllowance: Allowance | undefined;
    if (pleat && pleat !== "No Pleat") {
      const depthCode = pants.frontPleat?.pleatDepthCode || "302F";
      pc.push(depthCode);
      pleatAllowance = findOption(pants.frontPleat, pleat)?.allowances?.[depthCode];
      if (!bodyMode) {
        if (pleatAllowance) {
          notes.push("Seat +" + pleatAllowance.seat + " cm and thigh +" + pleatAllowance.thigh + " cm added for " + pleat.toLowerCase() + " (" + pleatAllowance.depth + " cm deep).");
        } else warnings.push("Trousers: no seat/thigh pleat allowance for \"" + pleat + "\"; add it on the factory site.");
      }
    }
    const pantsRow = !bodyMode && pleatAllowance ? withAllowance(row, pleatAllowance) : row;
    const pThread = s(row.pants_thread_color);
    if (matched(pants.threadColor, pThread)) pc.push("345H", "345F");
    else pc.push("345J:" + pThread, "345G:" + pThread);
    if (button && !matched(jacket.buttoncolor, button)) pc.push("3454:" + button);
    const pantsEmbs = monogram(row, "Trousers", "monogram_placement", "pants_monogram_text", "pants_monogram_font",
      "pants_monogram_thread_color", PANTS_EMB_POSITIONS, emb.MXK, pants.monogramFont, warnings, notes);
    details.push({
      categoryCode: "MXK",
      crafts: [...new Set(pc)].join(","),
      orderSizes: sizes(pantsRow, bodyMode ? PANTS_BODY : PANTS_SIZES, "Trousers", warnings, input.ranges?.MXK),
      orderEmbs: pantsEmbs,
      ...(bodyMode ? { versionStyle: fit(row.pants_fit) } : {}),
    });
    // Finished calf has no factory position and the factory ignores notes
    // (Daniel 2026-11-16), so knee + cuff do the work; nothing is sent.
  }

  // ---- Vest ----
  if (hasVest && vestCols) {
    if (!input.vest) blocking.push("The vest choices couldn't be read from the site; try again.");
    else {
      const vrow: Row = withVestFromJacket({ ...row, ...vestCols });
      let vc = catalogCodes(input.vest, vrow, VEST_BY_HAND, "Vest", warnings);
      // Lapel buttonhole: none on a V-Neck / U-Neck (the site skips the
      // step there) or when nothing was picked.
      const HOLES = ["4544", "4541", "4545", "4543"];
      if (vc.includes("4000") || vc.includes("4001")) vc = vc.filter((c) => !HOLES.includes(c));
      if (!vc.some((c) => HOLES.includes(c))) vc.push("4544");
      // Buckle (42C1:<buckle>) only with the back strap; older orders
      // without a buckle pick get the silver one.
      if (vc.includes("4200")) {
        if (!vc.some((c) => c.startsWith("42C1"))) vc.push("42C1:QZMAB01-2");
      } else vc = vc.filter((c) => !c.startsWith("42C1"));
      // Lining, buttons and thread: the vest's own picks (on a 3-piece suit
      // "Match Jacket" is saved as the jacket's pick); older 3-piece orders
      // without them use the jacket's.
      const lining = vestOnly ? s(vrow.vest_lining) : s(vrow.vest_lining) || s(row.jacket_lining);
      const liningCat = vestOnly ? input.vest.lining : jacket.lining;
      // The back is always the lining, the same one that lines the inside
      // (Daniel 2026-11-19): Back fabric "Specify lining" 4212:<lining> and
      // the back strap in that lining too (Waist belt fabric 42B3:<lining>);
      // a factory-matched lining uses Back fabric "Matched lining" 4210.
      if (!lining || matched(liningCat, lining) || s(row.facing_style) === "No Lining Construction") vc.push("4711", "4210");
      else if (lining === "Customer's Own Photo") {
        vc.push("4210");
        warnings.push("Vest lining: the customer sent their own lining photo; pick the lining (inside and back) on the factory site.");
      } else {
        vc.push("4714:" + lining, "4212:" + lining);
        if (vc.includes("4200")) vc.push("42B3:" + lining);
      }
      const vButton = vestOnly ? s(vrow.vest_button_color) : s(vrow.vest_button_color) || button;
      const buttonCat = vestOnly ? input.vest.buttoncolor : jacket.buttoncolor;
      if (vButton && !matched(buttonCat, vButton)) vc.push("4240:" + vButton);
      const vThread = vestOnly ? s(vrow.vest_thread_color) : s(vrow.vest_thread_color) || s(row.jacket_thread_color);
      const threadCat = vestOnly ? input.vest.threadColor : jacket.threadColor;
      vc.push(matched(threadCat, vThread) ? "464F" : "464D:" + vThread);
      // Button stitching: the vest's pick; older 3-piece orders without it
      // follow the jacket's (X / parallel / square).
      if (!vestOnly && !vc.some((c) => ["4643", "4644", "4646"].includes(c))) {
        const nail = ({ "X Shape Sewing Button": "4644", "II Shape Sewing Button": "4643", "Square Shape Sewing Button": "4646" } as Record<string, string>)[s(row.jacket_button_nail_method)];
        if (nail) vc.push(nail);
      }
      details.push({
        categoryCode: "MMJ",
        crafts: [...new Set(vc)].join(","),
        orderSizes: sizes(vrow, bodyMode ? VEST_BODY : VEST_SIZES, "Vest", warnings, input.ranges?.MMJ),
        orderEmbs: [],
        ...(bodyMode ? { versionStyle: fit(row.jacket_fit) } : {}),
      });
    }
  }

  // Fabric: the site stores "26SU218.DBV3529"; the factory's number is the part after the dot.
  // Pants on their own use the pants fabric.
  const fabricValue = hasJacket || vestOnly ? s(row.fabric) : s(row.pants_fabric) || s(row.fabric);
  const fabric = factoryFabric(row, hasJacket);
  if (!fabric) blocking.push("No fabric on this suit.");
  const pantsFabric = s(row.pants_fabric);
  if (isSuit && pantsFabric && pantsFabric !== fabricValue) {
    warnings.push("The trousers use a different fabric (" + pantsFabric + "); the factory order has one fabric, so fix it there.");
    notes.push("Trousers fabric: " + pantsFabric + ".");
  }

  if (!(input.height > 0)) blocking.push("No height on this order: enter it above.");
  if (!(input.weight > 0)) blocking.push("No weight on this order: enter it above.");

  const name = s(row.customer_name) || "Customer";
  const { first, last } = splitName(name);
  // factory_ref: set only when the suit had to go back under a new
  // reference after its draft was deleted on the factory site.
  const ref = s(row.factory_ref) || defaultFactoryRef(row);
  const remark = ["Scott's Suits " + ref + ".", ...notes].join(" ");

  const body: Record<string, unknown> = {
    orderNo: input.orderNo || "",
    submit: false,
    customerNo: ref,
    addProduct: false,
    amount: 1,
    isSample: 0,
    // T = 2-piece suit, S = 3-piece suit (jacket, trousers, vest).
    category: vestOnly ? "MMJ" : isSuit ? (hasVest ? "S" : "T") : hasJacket ? "MXF" : "MXK",
    measuresType: bodyMode ? 10001 : 10002,
    fabric,
    customer: {
      nickname: name,
      firstname: first,
      lastname: last,
      gender: "1002",
      remark,
      // Always cm: the factory reads every measurement in the height's unit,
      // and the measurements are cm (an inch height made it read 106.5 cm
      // chest as 106.5 in, Daniel 2026-10-25).
      height: input.heightUnit === "in" ? Math.round(input.height * 2.54 * 10) / 10 : input.height,
      heightUnit: 1019,
      weight: input.weight,
      weightUnit: input.weightUnit === "lb" ? 1018 : 1017,
    },
    orderDetails: details,
  };
  return { body, warnings, blocking };
}

// The factory's production status -> the site's shipping step (only ever
// moves an order forward; see SHIPPING_STATUSES in main.js).
// 10035 "Saving" and 10039 "Stay Payments" change nothing: a draft saved
// from here already shows "Stay Payments" before the admin submits it.
export const FACTORY_STAGE: Record<string, string> = {
  "10371": "sent_to_factory", // Under Checking
  "10374": "sent_to_factory", // Audit
  "206012": "sent_to_factory", // In procurement
  "10030": "cutting", // Pattern Making
  "10031": "sewing", // Production
  "10032": "finishing", // Stocked
  "10033": "factory_shipped", // On Delivery
  "10034": "factory_shipped", // Signed (received)
  "10044": "factory_shipped", // Delivered
};
export const SHIPPING_ORDER = [
  "", "sent_to_factory", "cutting", "sewing", "finishing", "factory_shipped",
  "final_check", "shipped", "out_for_delivery", "delivered",
];

// The suit's usual factory reference (customerNo): SS-<order>-<suit no.>.
export function defaultFactoryRef(row: Record<string, unknown>): string {
  const id = String(row.order_id ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase();
  return "SS-" + id + "-" + (Number(row.suit_number) || 1);
}
