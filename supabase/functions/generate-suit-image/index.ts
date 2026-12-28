// Scott Suits -- draws a picture sheet of a customer's finished suit.
//
// The sheet's panels are described to the model in words only: full suit
// front, full suit back, trousers back close-up, a sleeve-cuff close-up and a
// trouser-waistband close-up. Jacket-only orders get a top row of three whole
// jacket views (front, back, open) over a row of three close-ups (cuff, chest,
// hip pockets), so the jackets keep their natural width instead of being
// squeezed into narrow columns.
//
// How it's called:
//   * From the designer, right after the customer finishes designing a suit
//     and before the measurements / order form ("Generate My Suit"):
//       { preview: true, visual_spec }     start drawing -> { preview_id }
//       { preview_check: "<preview_id>" }  ask whether it's done yet
//     Optionally rate limited per visitor and per day (see PREVIEW_* below); previews
//     live in the suit_previews table.
//   * After the order is saved:
//       { attach: "<preview_id>", order_id, suit_number }
//                                          copy a finished preview onto the
//                                          order row (no second drawing)
//       { order_id, suit_number }          draw for an order row (once per suit)
//       { order_id, suit_number, check }   ask whether it's done yet
//     order_id is the random UUID only the customer's browser knows.
//     Starting a drawing (preview, or an order row) needs a signed-in
//     customer's token (Authorization: Bearer); guests get 401
//     { status: "signin" }. Checking and attaching don't.
//   * { ping: true }                       is this feature switched on?
//   * Optionally by the database when an order is marked completed
//     (supabase/sql/2_suit_image_trigger.sql), or by hand to redraw:
//       x-webhook-secret: <secret>   { id: "<order row id>", force: true }
//
// What it does: reads the row's `visual_spec` (plain-English suit
// description, no personal data -- built by buildVisualSpecText() in
// main.js), has Claude turn it into a detailed prompt (optional), then has
// OpenAI's image model draw it using the fabric / lining / button swatch
// photos as references, saves the JPEG in the public `suit-images` bucket
// and writes image_url / image_prompt / image_status onto the order row.
//
// Secrets (Supabase Dashboard > Edge Functions > Secrets):
//   OPENAI_API_KEY     required -- draws the image (platform.openai.com)
//   ANTHROPIC_API_KEY  optional -- writes a tailored prompt
//   WEBHOOK_SECRET     optional -- needed only for the database trigger /
//                      manual redraws
//   IMAGE_MODEL        optional, default gpt-image-2
//   IMAGE_QUALITY      optional, low | medium | high | auto (default high: small
//                      details like slanted cuff buttonholes need it)
//   IMAGE_SIZE         optional, default 2048x1360 (landscape sheet; falls back
//                      to 1536x1024 if the image API refuses the size)
//   IMAGE_COMPRESSION  optional, JPEG quality 0-100, default 95 (the API's own
//                      default left the close-ups blurry)
//   USE_LAYOUT_REFERENCE optional, set to "true" to also show the model the
//                      gray outline sheet (off by default: the panels are
//                      described in words only)
//   SITE_URL           optional, default https://scottssuits.com
//   PREVIEW_PER_ACCOUNT_PER_DAY optional, default 3; pictures one signed-in
//                      account can draw in 24 hours (0 = no limit)
//   PREVIEW_PER_VISITOR_PER_DAY optional; unset means no per-visitor limit
//   PREVIEW_PER_DAY    optional; unset means no daily limit (all visitors)
//   ANTHROPIC_MODEL    optional, default claude-sonnet-5-5 (faster than Opus;
//                      the key details and rules around its prompt are fixed text)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from "jsr:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk";

const BUCKET = "suit-images";
const LAYOUT_REFERENCE = "./assets/suit-layout-outline.jpg";
const STALE_PENDING_MS = 5 * 60 * 1000;
// Previews are checked every 3 s by a waiting customer: one round can't run
// past ~150 s, so 3 minutes without an update means it was cut off.
const PREVIEW_STALE_MS = 3 * 60 * 1000;

const env = (k: string, d = "") => (Deno.env.get(k) || d).trim();
const SUPABASE_URL = env("SUPABASE_URL");
const SITE_URL = env("SITE_URL", "https://scottssuits.com").replace(/\/+$/, "");

const supabase = createClient(SUPABASE_URL, env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, apikey, authorization, x-webhook-secret",
  "access-control-allow-methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });

// ---------------------------------------------------------------------------
// Reference images
// ---------------------------------------------------------------------------
type Ref = { label: string; src: string };

function parseSpec(visualSpec: string): { text: string; swatches: Ref[] } {
  const swatches: Ref[] = [];
  const text = visualSpec
    .split("\n")
    .filter((line) => {
      const m = line.match(/^Swatch ([^:]{1,60}): (\S+)$/);
      if (!m) return line.trim() !== "REFERENCE SWATCHES";
      swatches.push({ label: m[1], src: m[2] });
      return false;
    })
    .join("\n")
    .trim();
  return { text, swatches };
}

// Only ever fetch our own site's assets or a customer's uploaded lining
// photo -- visual_spec is written by the browser, so never trust a URL in it.
function safeUrl(src: string): string | null {
  if (/^\.\/assets\/[A-Za-z0-9._\-\/]+\.(jpe?g|png|webp)$/i.test(src) && !src.includes("..")) {
    return SITE_URL + src.slice(1);
  }
  const lining = SUPABASE_URL + "/storage/v1/object/public/lining-photos/";
  if (src.startsWith(lining) && /^[A-Za-z0-9._\-\/]+$/.test(src.slice(lining.length)) && !src.includes("..")) {
    return src;
  }
  return null;
}

async function loadRef(ref: Ref): Promise<{ label: string; blob: Blob } | null> {
  const url = safeUrl(ref.src);
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const type = res.headers.get("content-type") || "";
    if (!type.startsWith("image/")) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 8 * 1024 * 1024) return null;
    return { label: ref.label, blob: new Blob([buf], { type }) };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Option descriptions
// ---------------------------------------------------------------------------
// What every style option LOOKS like, for the picture generator.
//
// Keyed by the step label and the option's customer-facing name, exactly as
// buildVisualSpecText() (main.js) writes them ("Lapel Style: Peak Lapel").
// drawSheet() appends the matching text to each line so the image model is
// told what the option looks like instead of guessing from its name. Written
// from the catalog line drawings in assets/. "Wearer's left" is on the RIGHT
// of the picture in front views and on the LEFT in back views.
//
// When a catalog option is added, add it here too. When a step or option is
// renamed on the site, catalog.js keeps its old name as specLabel / specName
// and buildVisualSpecText() still writes that, so nothing here has to change.

const HIDDEN_OPTION_LABELS = [
  // Inside the garment, never visible in any panel.
  "Construction",
  "Felt Under Collar",
  "Felt Color",
  // The opening/closing hardware under a closed waistband.
  "Hook And Eye Style",
];

const NO_MONOGRAM = "no monogram or embroidery anywhere on the garment";
const MONO = "a small embroidered monogram (about 4 cm wide) spelling the Monogram Text exactly, in the Monogram Font style and the monogram thread color,";

// How the inside of the front is built, from Daniel's photos of two finished
// jackets (2026-12-28): the pen and waist pockets are on the wearer's left,
// the tab and button on the wearer's right.
const INSIDE_BAND = "inside: at chest height the suit fabric facing runs inward as a horizontal band of SUIT FABRIC about 7 cm tall with softly rounded corners, so the lining is one piece above the band and one piece below it; every pocket opening is edged with two thin lips of the LINING fabric";

const OPTION_LOOKS: Record<string, Record<string, string>> = {
  // ------------------------------------------------------------- JACKET
  Lining: {
    "Upload Your Own Photo (+$80)": "the customer's OWN lining fabric, shown in the swatch photo labelled \"lining (customer's own photo)\": copy its exact colors, pattern and scale; it is NOT matched to the suit fabric",
  },
  "Lapel Style": {
    "Notch Lapel": "classic notch lapel: the collar meets the lapel at a small V-shaped notch opening outward, and the lapel tip points sideways/slightly down",
    "Peak Lapel": "peak lapel: the lapel's upper edge sweeps UP into a sharp point aimed at the shoulder, nearly touching the collar, with only a narrow gap between them",
    "Semi-Notch Lapel": "semi-notch lapel: like a classic notch lapel, but the notch between collar and lapel is a SMALL, shallow V and the lapel tip points straight out sideways (level, not down), sitting close under the collar",
    "Fish Mouth Lapel": "fish mouth lapel: the collar and lapel are separated by a NARROW wedge-shaped opening like a slightly open fish's mouth: the collar end's short edge slopes down and inward to the seam, and just below it the lapel's top edge runs STRAIGHT OUT sideways, almost perfectly level, to a crisp pointed corner that reaches slightly further out than the collar end. The corner points sideways, not up and not down",
    "Semi-Peak Lapel": "semi-peak lapel: a small, shorter PEAK lapel: the lapel's top edge runs UPWARD from the collar seam toward the shoulder and ends in a SHARP, POINTED tip aimed up and outward, with only a narrow V-shaped gap between the collar end and that point (a lower, softer point than a full peak lapel, but clearly a point, never a squared notch)",
    "Shawl": "shawl collar: one continuous smoothly rounded lapel-and-collar edge from the back of the neck down to the button, with NO notch, NO peak and NO break between collar and lapel",
    "Arc Lapel": "arc lapel (an arc-bottom shawl collar): like a SHAWL, collar and lapel are one continuous smooth piece from the back of the neck down, with NO notch, NO peak and NO corner. It is a shawl collar with no notch whose opening is a deep V, but each lapel is shaped like a long TONGUE with a BLUNT ROUNDED END, not like a tapering crescent. Only in the last short stretch does the lapel's outer edge turn through a tight round bend (like the end of a tongue or a butter knife) and run almost SIDEWAYS, close to horizontal, in to the top button. So the two lapels end side by side as two wide rounded lobes that meet at the button, and the outer edges of the two lapels together draw a wide round-bottomed shape that dips to a small point at the button, like the bottom of a heart turned upside down or a curly bracket lying on its side. The lapel's outer edge does NOT run as one long diagonal line into the jacket's front edge and the lapel does NOT taper to a thin point. The lapels do NOT form a U, oval or horseshoe and do NOT bulge outward. A thin horizontal seam line crosses the collar at the back of the neck",
    "Diamond Lapel": "diamond lapel, a cross between a shawl collar and a peak lapel: like a SHAWL, collar and lapel are one continuous piece starting right at the back of the neck, with NO notch, gap or step between them; like a PEAK lapel, it has one SHARP pointed corner. From the neck the edge runs in a straight line down and OUTWARD to that sharp point in the UPPER third of the lapel (about level with the chest pocket), then a much longer straight edge runs back INWARD to where the lapels meet at the top button, so each lapel is a tall kite shape. Both lapels are identical mirror images; the lapel is no wider than the chosen lapel width",
  },
  "Lapel Width": {
    Standard: "standard lapel width, about 9 cm at its widest",
    Thin: "slim lapels, about 8 cm at the widest, visibly narrower than standard",
    Wide: "wide lapels, about 10 cm at the widest, reaching well toward the shoulder",
    "Extra Wide": "extra-wide statement lapels, about 11 cm at the widest, reaching close to the sleeve seam",
  },
  "Lapel Buttonhole": {
    "Left Buttonhole": "one buttonhole on the wearer's LEFT lapel; none on the right",
    "Double Left Buttonhole": "TWO buttonholes stacked on the wearer's LEFT lapel; none on the right",
    "Right & Left Buttonhole": "one buttonhole on EACH lapel, mirrored at the same height",
    "No Lapel Buttonhole": "NO buttonhole on either lapel; both lapels are plain",
  },
  // Lapel buttonhole style (2026-11-03): machine sewn, or one of the
  // factory's handmade lapel buttonhole shapes, sewn in the lapel buttonhole
  // thread color.
  "Lapel Buttonhole Style": {
    "Machine Sewn": "a neat, flat machine-sewn keyhole buttonhole",
    Handmade: "a HANDMADE keyhole buttonhole: a straight slit edged with a raised, slightly glossy, hand-stitched corded edge that ends in a small rounded eye at the end nearest the lapel edge",
    "Handmade Knotted End": "a HANDMADE straight buttonhole with a raised hand-stitched corded edge, a rounded eye at one end and a small squared knot (bar) at the other end",
    "Handmade Small Round End": "a HANDMADE straight buttonhole sewn in thick, raised, rope-like hand stitches (a visibly twisted purl edge) ending in a small round eye",
    "Handmade Downward Arc": "a HANDMADE buttonhole that curves like a shallow smile (the middle dips, both ends turn up), with a raised hand-stitched corded edge and a rounded eye at one end",
    "Handmade Upward Arc": "a HANDMADE buttonhole that bows like a shallow arch (the middle rises, both ends turn down), with a raised hand-stitched corded edge and a rounded eye at one end",
    "Journey of Life Handmade": "a decorative HANDMADE buttonhole whose stitched line runs in a gentle WAVE (like a small ribbon or wave) and finishes in a small curled loop at the end, all in raised hand-stitched cord",
    "Light of Victory Handmade": "a decorative HANDMADE buttonhole shaped like an ARROW: a straight raised hand-stitched slit with a small flared, spiky arrowhead tip at one end and a short crossbar at the other",
    "Rose End Handmade": "a decorative HANDMADE buttonhole: a straight raised hand-stitched slit with a small round ROSE (a tight stitched spiral, like a rosette) at one end",
    "Vertical Flower Handmade": "a decorative HANDMADE buttonhole standing VERTICALLY like a flower: a straight stitched stem with a small three-petal flower of stitched loops at its top",
  },
  "Front Button": {
    "Single Breasted One Button": "single-breasted, ONE button at the waist; the lapels roll long, down to that button",
    "Single Breasted Two Buttons": "single-breasted, TWO buttons in a vertical line; only the top one fastens at the waist",
    "Single Breasted Three Buttons": "single-breasted, THREE buttons in a vertical line; the lapels roll to the top button",
    "Double Breasted 6X2": "double-breasted, SIX buttons in THREE rows of two: the TOP row sits high on the chest and is spaced WIDER apart (the two buttons sit further out, near the lapel edges); the MIDDLE and BOTTOM rows are spaced closer together and line up directly above each other. The lapels roll down to the middle row, and the jacket fastens at the MIDDLE row; the bottom row is decorative",
    "Double Breasted 4X2": "double-breasted, FOUR buttons in TWO rows of two forming a square: both rows the same width apart, one row at the waist and one about a hand's width below it. The lapels roll down to the TOP row, and the jacket fastens at the top row",
    "Double Breasted 6X3": "double-breasted, SIX buttons in THREE rows of two forming two straight, parallel vertical columns with equal spacing between rows, all rows the same width apart (no wider top row). The lapels roll down to the TOP row, which sits fairly high on the chest, and the jacket fastens there",
    "Double Breasted 4X1": "double-breasted, FOUR buttons in TWO rows: the TOP pair sits high on the chest, spaced VERY wide apart (almost out toward the armholes, outside the lapels); the BOTTOM pair sits at the waist, spaced normally. The lapels roll low, down to the bottom row, and the jacket fastens with ONE button on the bottom row",
    "Double Breasted One Button": "double-breasted wrap with ONE single button at the waist, on the front edge of the overlap; no other buttons on the front. The lapels roll low, down to that button",
    "Double Breasted 2X1": "double-breasted, TWO buttons side by side in ONE row at the waist, nothing above or below them. The lapels roll low, down to that row, and the jacket fastens with ONE of them",
    "Double Breasted 6X1": "double-breasted, SIX buttons in THREE rows of two forming a V that narrows downward: the TOP pair is spaced widest, the MIDDLE pair narrower, the BOTTOM pair narrowest. The lapels roll low, down to the bottom row, and the jacket fastens with ONE button on the bottom row",
  },
  "Top Sleeve Crown Type": {
    "Regular Armhole": "smooth, clean sleeve head where the sleeve meets the shoulder",
    "Naples Sleeve": "Neapolitan 'spalla camicia' sleeve head: small soft gathers/shirring puckers at the top of the sleeve where it meets the shoulder",
    "Close Seam Sleeve": "smooth sleeve head with a fine line of topstitching along the armhole seam at the top of the sleeve",
  },
  "Chest Pocket": {
    "Normal Pocket": "a straight welt breast pocket on the wearer's left chest, angled slightly upward toward the arm",
    "Boat Shape Pocket": "a 'barchetta' boat-shaped breast welt pocket on the wearer's left chest: its lower edge curves gently like the hull of a boat",
    "Besom Pocket": "ONE double-besom breast pocket on the wearer's left chest, angled slightly upward toward the arm: a single slit opening about 11 cm long edged by two thin piped lips of the suit fabric (one just above the opening and one just below it, each about 4 mm tall, touching each other), so the whole pocket is one slim band under 1 cm tall; flush with the chest, no welt strip and no flap",
    "Patch Pocket No Flap": "a patch breast pocket sewn on top of the wearer's left chest with rounded bottom corners and no flap",
    "No Pocket": "NO breast pocket at all; the left chest is plain",
  },
  "Lower Pockets": {
    "Besom Pocket": "two straight, horizontal double-besom hip pockets (two thin piped lips each), no flaps",
    "Besom + Besom Ticket": "two straight, horizontal double-besom hip pockets (two thin piped lips each, no flaps), plus ONE smaller double-besom ticket pocket (two thin lips, no flap) about 4 cm above the wearer's right hip pocket only",
    "Flat Welt Pocket": "two hip pockets that look like a classic suit breast welt pocket (the ordinary chest pocket on most suits), only lower (at hip level) and a little wider: each is a THIN, flat, upright rectangular welt strip of the suit fabric only about 2 cm tall (about one-seventh as tall as it is wide, far thinner than a pocket flap) sewn over a straight horizontal opening, with neatly stitched ends, clearly visible as a raised band. NO flaps and NO besom (thin piped slit) openings",
    "Besom Slant Pocket": "two double-besom hip pockets (two thin piped lips each, no flaps) cut on a DIAGONAL of about 20 degrees, each rising toward the front buttons ('/' on the left of the picture, '\\' on the right)",
    "Flap Pockets": "two straight horizontal hip pockets with rectangular flaps",
    "Flap Pockets + Besom Ticket": "two straight horizontal hip pockets with rectangular flaps, plus ONE smaller double-besom ticket pocket (two thin lips, no flap) about 4 cm above the wearer's right hip pocket only",
    "Flap Pockets + Flap Ticket Pocket": "two straight horizontal hip pockets with rectangular flaps, plus ONE smaller flap ticket pocket (a two-thirds-size copy of a hip pocket, with its own flap) about 4 cm above the wearer's right hip pocket only",
    "Slant Flap Pocket": "two hip pockets with rectangular flaps ('hacking' pockets) cut on a DIAGONAL of about 20 degrees, each rising toward the front buttons ('/' on the left of the picture, '\\' on the right)",
    "Slant Flap + Besom Ticket": "two hip pockets with rectangular flaps cut on a DIAGONAL of about 20 degrees, each rising toward the front buttons ('/' on the left of the picture, '\\' on the right), plus ONE smaller double-besom ticket pocket (two thin lips, no flap) about 4 cm above the wearer's right hip pocket only, at the same slant as it",
    "Slant Flap + Flap Ticket Pocket": "two hip pockets with rectangular flaps cut on a DIAGONAL of about 20 degrees, each rising toward the front buttons ('/' on the left of the picture, '\\' on the right), plus ONE smaller flap ticket pocket (a two-thirds-size copy of a hip pocket, with its own flap) about 4 cm above the wearer's right hip pocket only, at the same slant as it",
    "Diamond Flap": "two straight horizontal hip pockets, each covered by a flap whose bottom edge comes to a shallow point in the middle (a wide, flat V), no buttons",
    "Diamond Flap With Buttons": "two straight horizontal hip pockets, each covered by a flap whose bottom edge comes to a shallow point in the middle (a wide, flat V), with one small button sewn in the middle of each flap",
    "Patch Pocket": "two square patch pockets sewn on top of the jacket at the hips, open at the top, no flaps",
    "Patch Pocket + Besom Ticket": "two patch hip pockets sewn on top of the jacket, open at the top, no flaps, plus ONE double-besom ticket pocket (two thin lips, no flap; not a patch) about 4 cm above the wearer's right patch pocket only",
    "High-Back Patch Pocket": "two patch hip pockets whose top edge slopes, higher at the back (side) than at the front",
    "High-Back Patch + Besom Ticket": "two high-back patch hip pockets (top edge higher at the side seam than at the front), plus ONE double-besom ticket pocket (two thin lips, no flap; not a patch) about 4 cm above the wearer's right patch pocket only",
    "No Front Pocket": "NO hip pockets at all; the lower front of the jacket is plain",
  },
  "Button Nail Method": {
    "X Shape Sewing": "four-hole buttons sewn on with the thread crossing in an X",
    "Parallel Sewing": "four-hole buttons sewn on with two parallel thread bars (=)",
    "Square Sewing": "four-hole buttons sewn on with the thread forming a small hollow square outline: four short thread bars joining each hole to its neighbours around the edge, with no thread crossing the middle",
  },
  "Facing Style": {
    "Round Shape Facing": "fully lined jacket: inside, the fabric facing beside the front edge curves in a rounded shape at the hem, and the rest of the inside is the chosen lining",
    "Half Lining W/ Fabric Facing": "half-lined jacket: lining only across the upper back and shoulders and down the front facings; the lower back inside is unlined with neat bound seams",
    "No Lining Construction": "UNLINED jacket: no lining at all inside; the inside shows the suit fabric facings and neat bound seams",
  },
  "Inside Pocket Style": {
    "Regular Inner Pocket": INSIDE_BAND + "; a welt pocket on each side of the chest, cut into that band (the one on the wearer's RIGHT closed by a small pointed tab and button made of the lining, sewn INSIDE; the outside of the jacket has no tab or button at the chest), a short pen pocket welt just below the wearer's LEFT chest pocket, and ONE more welt pocket at waist height on the wearer's LEFT side only",
    "Fashion Inner Pocket": INSIDE_BAND + "; a welt pocket on each side of the chest, cut into that band (the one on the wearer's RIGHT closed by a small pointed tab and button made of the lining, sewn INSIDE; the outside of the jacket has no tab or button at the chest), a short pen pocket welt just below the wearer's LEFT chest pocket, and a welt pocket at waist height on BOTH sides",
    "Combination Inner Pocket": INSIDE_BAND + "; a welt pocket on each side of the chest, cut into that band (the one on the wearer's RIGHT closed by a small pointed tab and button made of the lining, sewn INSIDE; the outside of the jacket has no tab or button at the chest) with a short welt just below it; on the wearer's left, a narrow upright pen slot high on the facing near the lapel, a small teardrop-shaped pen pocket just below the chest pocket, and ONE more welt pocket at waist height",
    "Water Drop Pen Pocket": INSIDE_BAND + "; a welt pocket on each side of the chest, cut into that band (the one on the wearer's RIGHT closed by a small pointed tab and button made of the lining, sewn INSIDE; the outside of the jacket has no tab or button at the chest); just below the wearer's LEFT chest pocket a small water-drop (teardrop) shaped pen pocket; and ONE more welt pocket at waist height on the wearer's LEFT side only",
    "No Inner Pockets": "inside: NO pockets at all; the lining and facings are plain, with no welts, tabs or buttons",
  },
  "Monogram Placement": {
    "No Monogram": NO_MONOGRAM,
    "Left Inside Pocket": MONO + " on the suit fabric (the inside front facing, NOT the lining) just above the wearer's left inside pocket (only visible when the jacket is open)",
    "Right Inside Pocket": MONO + " on the suit fabric (the inside front facing, NOT the lining) just above the wearer's right inside pocket (only visible when the jacket is open)",
    "Inside Pocket Satin Tape": MONO + " on a small name label above the wearer's left inside pocket (only visible when the jacket is open)",
    "Middle Under Collar": MONO + " centred on the underside of the collar (not visible from the outside)",
    "Left Lapel Placement": MONO + " on the wearer's left lapel, angled along it below the buttonhole",
    "Above Left Sleeve Cuff": MONO + " about 2 cm above the hem of the wearer's left sleeve, beside the cuff buttons",
    "Above Right Sleeve Cuff": MONO + " about 2 cm above the hem of the wearer's right sleeve, beside the cuff buttons",
    // Pants
    "Left Back Pocket": MONO + " just above the wearer's left back pocket; it is TINY and discreet: no wider than a quarter of the back pocket opening, letters no taller than the pocket's button",
    "Right Side Below Waistband Seam": MONO + " on the front of the trousers just below the waistband on the wearer's right",
    "Inside Left Waist": MONO + " on the inside of the waistband (not visible from the outside)",
  },
  // The factory's embroidery fonts (catalog.js MONOGRAM_FONT_OPTIONS, shown names).
  "Monogram Font": {
    "Calligraphy": "a formal copperplate calligraphy script: flowing, joined, slanted letters with fine hairlines and looped capitals",
    "Script": "a smooth, joined cursive script with rounded, gently slanted letters",
    "Book Script": "a classic formal script: elegant joined letters, lightly slanted, with modest loops",
    "Gradl": "an ornate engraver's script: tall, finely flourished, joined letters with sweeping capitals",
    "Bradley": "a casual handwritten script, like neat pen handwriting: joined, slightly uneven letters",
    "Times Roman": "a classic serif typeface like Times Roman: upright letters with small serifs",
    "Cochin": "an elegant old-style serif with delicate, slightly flared serifs",
    "Kennerley Old Style": "a bold old-style serif: upright, heavy letters with wedge serifs",
    "Old English": "an Old English blackletter (gothic) typeface with angular, broken strokes",
    "Block": "plain bold block letters: an upright, condensed sans-serif with no serifs",
    "Bank Gothic": "wide, squared-off sans-serif capitals (small capitals for lowercase), like Bank Gothic",
  },
  "Back Vents": {
    "Side Vent": "TWO side vents: a vertical slit at the bottom of the back on each side seam; no centre vent",
    "Center Vent": "ONE centre vent: a single vertical slit up the middle of the lower back",
    "No Vent": "NO vents: the back hem is closed all the way round",
  },
  "Sleeve Cuff Styles": {
    "Opening Sleeve Cuff": "working (functional) cuff buttonholes in a straight vertical row along the sleeve vent; drawn CLOSED and buttoned",
    "Imitation Buttonhole Sleeve Cuff": "decorative stitched buttonholes in a straight vertical row along a closed sleeve vent",
    "Opening Sleeve Cuff With Slant Buttons": "working cuff buttonholes on a DIAGONAL vent: the vent edge runs at a steep angle and the buttons climb along it in a diagonal line, the lowest button furthest toward the middle of the sleeve and each higher button further toward the back seam; drawn CLOSED and buttoned",
    "Imitation Buttonhole Cuff With Slant Buttons": "decorative buttonholes on a DIAGONAL closed vent: the vent edge runs at a steep angle and the buttons climb along it in a diagonal line, the lowest button furthest toward the middle of the sleeve and each higher button further toward the back seam",
  },
  "Buttons On Sleeve Cuff": {
    "3 Flat Button": "THREE cuff buttons in a vertical row with small even gaps between them, horizontal buttonholes",
    "4 Flat Button": "FOUR cuff buttons in a vertical row with small even gaps between them, horizontal buttonholes",
    "5 Flat Button": "FIVE cuff buttons in a vertical row with small even gaps between them, horizontal buttonholes",
    "4 Overlap Button": "FOUR 'kissing' cuff buttons: each overlaps the edge of the next, no gaps, horizontal buttonholes",
    "5 Overlap Button": "FIVE 'kissing' cuff buttons: each overlaps the edge of the next, no gaps, horizontal buttonholes",
    "6 Overlap Button": "SIX 'kissing' cuff buttons: each overlaps the edge of the next, no gaps, horizontal buttonholes",
    "4 Slant Flat Button": "FOUR cuff buttons with small gaps between them, each buttonhole slit tilted about 35 degrees upward away from its button (diagonal, never horizontal)",
    "5 Slant Flat Button": "FIVE cuff buttons with small gaps between them, each buttonhole slit tilted about 35 degrees upward away from its button (diagonal, never horizontal)",
    "4 Slant Overlap Button": "FOUR 'kissing' cuff buttons overlapping each other, each buttonhole slit tilted about 35 degrees upward away from its button (diagonal, never horizontal)",
    "5 Slant Overlap Button": "FIVE 'kissing' cuff buttons overlapping each other, each buttonhole slit tilted about 35 degrees upward away from its button (diagonal, never horizontal)",
    "6 Slant Overlap Button": "SIX 'kissing' cuff buttons overlapping each other, each buttonhole slit tilted about 35 degrees upward away from its button (diagonal, never horizontal)",
    "Button Less Sleeve (4 Buttons)": "NO cuff buttons: only FOUR stitched buttonholes in a vertical row on the sleeve, with no buttons sewn on",
  },

  // Jacket and pants both use the "Pick Stitching" step label.
  "Pick Stitching": {
    None: "NO pick stitching: the edges and seams are plain, with no visible row of small stitches",
    "Collar, Lapels & Front": "pick stitching ONLY on the collar, lapels and front edges: a fine row of small, evenly spaced hand-look stitches in thread matching the fabric, about 0.6 cm in from the edge, running all around the lapel and collar edges and down the jacket's front edges; the pockets and all seams are plain with NO pick stitching; subtle, visible up close",
    "Lapels Only": "pick stitching ONLY on the lapels: one fine row of small, evenly spaced hand-look stitches in thread matching the fabric, right at the edge (about 0.15 cm in), along both lapel edges from the notch down to the top button; the collar, the front edges below the button, the pockets and all seams are plain with NO pick stitching; subtle, visible up close",
    "Collar to Hem, Double Row": "DOUBLE pick stitching ONLY on the collar, lapels and front edges: TWO parallel fine rows of small, evenly spaced hand-look stitches in thread matching the fabric, one right at the edge (about 0.15 cm in) and one about 0.7 cm in, running all around the lapel and collar edges and down the jacket's front edges; the pockets and all seams are plain with NO pick stitching; subtle, visible up close",
    "Chest Pocket & Flaps": "pick stitching ONLY on the pockets: one fine row of small, evenly spaced hand-look stitches in thread matching the fabric, right at the edge (about 0.15 cm in), along the top edge of the chest pocket and around the sides and bottom of each lower pocket flap; the lapels, collar, front edges and all seams are plain with NO pick stitching; subtle, visible up close",
    "Lapels & Edges": "pick stitching: a fine row of small, evenly spaced hand-look stitches in thread matching the fabric, about 0.6 cm in from the edge, running all around the lapel and collar edges, down the jacket's front edges and around the pockets; subtle, visible up close",
    "Lapels, Edges & Seams": "pick stitching: a fine row of small, evenly spaced hand-look stitches in thread matching the fabric, about 0.6 cm in from the edge, running all around the lapel and collar edges and down the jacket's front edges, AND alongside the main seams (shoulder, sleeve and back seams) and around the pockets; subtle, visible up close",
    "Front Pockets": "pick stitching on the trousers: a fine row of small, evenly spaced hand-look stitches in thread matching the fabric, about 0.6 cm in from the edge of each front pocket opening; subtle, visible up close",
  },

  // Where the "Front & Sleeve Buttonhole Color" thread goes (asked only when
  // it isn't matched to the fabric).
  // "Bottom Sleeve Buttonhole" was drawn as an extra open contrast buttonhole
  // under the buttons (twice, the second time with a sixth button for it), so
  // it names the lowest button's own buttonhole and cuffCountText() lists the
  // buttonholes one by one with their thread colors. Worded without "extra"
  // or "open": naming those made the model draw them.
  "Which Buttonholes Get the Color": {
    "Front & Sleeves": "the front buttonholes AND every sleeve cuff buttonhole are stitched in the front & sleeve buttonhole thread color",
    "Sleeves Only": "ONLY the sleeve cuff buttonholes are stitched in the front & sleeve buttonhole thread color; the front buttonholes are stitched in thread matching the fabric",
    "Bottom Sleeve Buttonhole": "on each sleeve the cuff buttons and buttonholes are drawn exactly as for any cuff (one buttonhole per button, each running from under its own button); the ONLY difference is the thread color of ONE of those buttonholes: the buttonhole of the LOWEST button, the button nearest the cuff edge, is stitched in the front & sleeve buttonhole thread color, buttoned and tucked under that lowest button just like the buttonholes above it. Every other cuff buttonhole and the front buttonholes are stitched in thread matching the fabric",
    "Top Front Buttonhole": "ONLY ONE buttonhole, the TOP front closure buttonhole (the highest buttonhole on the jacket front, the one for the top fastening button), is stitched in the front & sleeve buttonhole thread color as a single contrast accent; every other front buttonhole and all sleeve cuff buttonholes are stitched in thread matching the fabric",
  },

  // -------------------------------------------------------------- PANTS
  "Waist Line Height": {
    Standard: "standard waistband, about 4 cm tall",
    Tall: "taller waistband, about 5 cm",
  },
  "Waistband Extension Style": {
    "Round Shape": "a short tab (about 5 cm) from the waistband on the viewer's right, lying over the centre front and pointing to the viewer's left, with a ROUNDED end and one button",
    "Round Shape (No Button/Hole)": "a short tab from the waistband on the viewer's right, lying over the centre front and pointing to the viewer's left, with a ROUNDED end and no visible button",
    "Long Round Shape": "a LONG extension: the waistband on the viewer's right runs across the whole front, past the belt loop on the viewer's left, and ends near the viewer's left hip in a ROUNDED tip with one button",
    "Arrow Shape": "a short tab (about 5 cm) from the waistband on the viewer's right, lying over the centre front and tapering to a POINT on the viewer's left like an arrowhead, with one button",
    "Arrow Shape (No Button/Hole)": "a short tab (about 5 cm) from the waistband on the viewer's right, lying over the centre front and tapering to a POINT on the viewer's left like an arrowhead, no visible button",
    "Square Shape": "a short tab (about 5 cm) from the waistband on the viewer's right, lying over the centre front and pointing to the viewer's left, with a SQUARE end and one button",
    "Square Shape (No Button/Hole)": "a short tab from the waistband on the viewer's right, lying over the centre front and pointing to the viewer's left, with a SQUARE end, no visible button",
    "Square Waistband Centered": "no tab: the two waistband ends meet edge to edge exactly at the centre front above the fly, no visible button",
    "Square Shape W/ Long Extension": "a LONG extension: the waistband on the viewer's right runs across the whole front, past the belt loop on the viewer's left, and ends near the viewer's left hip in a SQUARE end with one button",
  },
  "Waistband Style": {
    "Normal Waistband": "a plain, straight waistband with no side adjusters",
    "Elastic Waistband On Side Buttons": "on each side of the waistband a small square fabric tab buttoned onto the waistband, with a second button beside it to let it out; no buckles",
    "Arrow Shape Belt W/ Adjustable Buckle": "no belt loops at the sides; on each side of the waistband a pointed, arrow-shaped fabric strap threaded through a small metal buckle",
    "Adjustable Waistband On Side W/ Buckle": "on each side of the waistband a short fabric side-adjuster tab closing through a small metal buckle, with a button beside it",
  },
  "Front Pleat": {
    "No Pleat": "flat-front trousers: NO pleats, only a pressed crease down each leg",
    "Single Pleat": "ONE reverse pleat on each side of the front (folding toward the side pocket), just below the waistband, flowing into the crease",
    "Double Pleat": "TWO reverse pleats on each side of the front (folding toward the side pocket), just below the waistband",
  },
  "Belt Loops": {
    "Belt Loops": "standard straight vertical belt loops around the waistband",
    "X Loops": "belt loops made of two crossed fabric strips forming an X",
    "No Belt Loop": "NO belt loops anywhere on the waistband",
  },
  "Front Pocket Style": {
    "Slant Pocket": "slanted side pockets: the opening runs diagonally from the waistband down to the side seam",
    "Besom": "front besom pockets: a near-vertical piped opening with TWO lips on each side of the front, set in from the side seam",
    "On Seam Pocket": "pockets hidden in the side seams: the opening runs straight down along each side seam, almost invisible from the front",
    "Moon Shape Pocket": "curved 'moon' (jeans-style) front pockets: the opening scoops in a curve from the waistband to the side seam",
    "Moon Shape Pocket + Coin Pocket": "curved 'moon' front pockets, plus a small rectangular coin pocket inside the wearer's right pocket",
  },
  "Bottom Style": {
    Hem: "plain hemmed trouser bottoms, NO turn-ups",
    "Thin Cuff": "trouser bottoms with a THIN turn-up (cuff) about 3.5 cm tall",
    "Classic Cuff": "trouser bottoms with a classic turn-up (cuff) about 4 cm tall",
    "Tall Cuff": "trouser bottoms with a tall turn-up (cuff) about 5 cm tall",
    "Inside Ankle Zipper": "plain hemmed trouser bottoms, NO turn-ups, with a short (about 12 cm) zipper set into the INNER leg seam (inseam) of each leg, running straight up from the hem on the inside of the ankle; closed, with a slim zipper tape and small pull matching the fabric color. Nothing on the outer side seam",
    "Outside Ankle Zipper": "plain hemmed trouser bottoms, NO turn-ups, with a short (about 12 cm) zipper set into the OUTER side seam of each leg, running straight up from the hem on the outside of the ankle; closed, with a slim zipper tape and small pull matching the fabric color. Nothing on the inner leg seam",
  },
  "Watch Pocket Placement": {
    "Welt Pocket Below Waistband": "a small welt watch pocket just below the waistband on the wearer's right front",
    "Flap Pocket With Button": "a small pointed flap watch pocket with one button, just below the waistband on the wearer's right front",
    "Pocket In Top Of Waistband": "a small watch pocket opening set into the top edge of the waistband on the wearer's right",
    "No Watch Pocket": "no watch pocket",
  },
  "Back Waist Shape": {
    "No V Open": "back waistband is one straight continuous band across the centre back seam",
    "Back Waist Seam V Shape": "the back waistband has a small V-shaped notch opening at the top of the centre back seam",
    "Back Seam W/ Straight 3/8 Top Open": "the back waistband is split at the centre back seam with a small straight gap at the top",
  },
  "Back Pocket Style": {
    "Besom With Buttons": "TWO back pockets, each a double-besom (two lips) with one button below it",
    "Besom, Left Button": "TWO double-besom back pockets; only the wearer's LEFT one has a button below it",
    "Besom, No Buttons": "TWO double-besom back pockets with NO buttons",
    "Besom, Round Button Tab": "TWO double-besom back pockets, each closed by a small tab of the suit fabric (about 2.5 cm wide, 4.5 cm long) that comes out of the slit opening itself, from BETWEEN the two lips: its top starts at the slit line in the middle of the pocket, it covers a short piece of the lower lip and hangs below it (it never starts at the pocket's bottom edge and never covers the upper lip), with a fine seam down its middle from the slit to the button, its bottom end ROUNDED like a U, with one button in the middle of the tab; no flaps",
    "Besom, Pointed Button Tab": "TWO double-besom back pockets, each closed by a small tab of the suit fabric (about 2.5 cm wide, 4.5 cm long) that comes out of the slit opening itself, from BETWEEN the two lips: its top starts at the slit line in the middle of the pocket, it covers a short piece of the lower lip and hangs below it (it never starts at the pocket's bottom edge and never covers the upper lip), with a fine seam down its middle from the slit to the button, straight sides ending in a V-shaped POINT, with one button in the middle of the tab; no flaps",
    "Right Besom With Button": "ONE double-besom back pocket on the wearer's RIGHT only, with a button below it; no pocket on the left",
    "Right Besom, No Button": "ONE double-besom back pocket on the wearer's RIGHT only, no button; no pocket on the left",
    "Rhombus Pocket Flap": "TWO back pockets with flaps whose lower edge comes to a shallow V point (rhombus), each with one button",
    "Peach Shape Pocket Flap": "TWO back pockets with flaps shaped like a curly bracket: straight short sides, ROUNDED bottom corners, and a lower edge that sweeps gently down into a small POINT in the middle (never a plain rounded or half-moon flap), each with one button above the point",
    "No Pocket": "NO back pockets",
  },
};

// Adds "Looks like: ..." to every spec line that has a description, and drops
// lines that are never visible. Lines without a description pass unchanged.
function describeSpec(spec: string): string {
  return spec
    .split("\n")
    .filter((line) => !HIDDEN_OPTION_LABELS.some((l) => line.startsWith(l + ": ")))
    .map((line) => {
      const m = line.match(/^([^:]+): (.+)$/);
      if (m && m[1] === "Button Color") {
        const b = buttonChoice(spec);
        if (b && b.matched) return line + " -- looks like: " + MATCHED_BUTTONS;
        // The hex is an average of the whole photo; the photo and the material are what count.
        if (b) return "Button Color: " + b.name + (b.material ? " (" + b.material + " button)" : "") + (buttonWords(b) ? " -- looks like: " + buttonWords(b) : "") + "; copy the button photo exactly";
      }
      const look = m && (m[1] === "Lining" && /^matched to the fabric color/i.test(m[2]) ? PLAIN_MATCH_LINING
        : m[1] === "Lining" && /\((Artistic Print|Prints) pattern/.test(m[2]) ? ARTISTIC_PRINT_LINING
        : m[1] === "Lining" && /\(Stripes pattern/.test(m[2]) ? STRIPE_LINING
        : m[1] === "Lining" && /\(Dots & Geometric pattern/.test(m[2]) ? GEOMETRIC_LINING
        : OPTION_LOOKS[m[1]] && OPTION_LOOKS[m[1]][m[2].trim()]);
      return look ? line + " -- looks like: " + look : line;
    })
    .join("\n");
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------
// What the folded-open front in the jacket-only sheet shows inside. The model
// scattered welts down the lining and put the button tab on the outside. This
// is the wearer's left front; the right one (tab and button) is in layoutFor.
const INSIDE_VIEW: Record<string, string> = {
  "Regular Inner Pocket": "exactly ONE horizontal inside welt pocket at chest height, level with the outside chest pocket, cut into a horizontal band of suit fabric (about 7 cm tall, rounded corners) that runs inward from the facing, with lining above and below the band and thin lips of the lining fabric edging the pocket; a short pen pocket welt (about 5 cm wide) a little below it, still on the band; and ONE more horizontal welt pocket at waist height, in the lining",
  "Fashion Inner Pocket": "exactly ONE horizontal inside welt pocket at chest height, level with the outside chest pocket, cut into a horizontal band of suit fabric (about 7 cm tall, rounded corners) that runs inward from the facing, with lining above and below the band and thin lips of the lining fabric edging the pocket; a short pen pocket welt (about 5 cm wide) a little below it, still on the band; and ONE more horizontal welt pocket at waist height, in the lining",
  "Combination Inner Pocket": "exactly ONE horizontal inside welt pocket at chest height, level with the outside chest pocket, cut into a horizontal band of suit fabric (about 7 cm tall, rounded corners) that runs inward from the facing, with lining above and below the band and thin lips of the lining fabric edging the pocket; a narrow upright pen slot high on the facing near the lapel; a small teardrop-shaped pen pocket just below the chest welt, still on the band; and ONE more horizontal welt pocket at waist height, in the lining",
  "Water Drop Pen Pocket": "exactly ONE horizontal inside welt pocket at chest height, level with the outside chest pocket, cut into a horizontal band of suit fabric (about 7 cm tall, rounded corners) that runs inward from the facing, with lining above and below the band and thin lips of the lining fabric edging the pocket; a small water-drop (teardrop) shaped pen pocket just below it, still on the band; and ONE more horizontal welt pocket at waist height, in the lining",
  "No Inner Pockets": "NO inside pockets at all: the facing and lining are completely plain",
};

// Ankle zipper bottoms (Pant Bottoms "Inside/Outside Ankle Zipper"): which
// seam the zipper is in, or "" for none.
function ankleZipper(spec: string): "" | "inside" | "outside" {
  const bottom = (spec.match(/^Bottom Style: (.+)$/m) || [])[1] || "";
  if (!/ankle zipper/i.test(bottom)) return "";
  return /outside/i.test(bottom) ? "outside" : "inside";
}

function layoutFor(jacketOnly: boolean, spec = ""): string {
  if (vestOnly(spec)) {
    const st = stitchChoice(spec);
    const stitchNote = st ? ", with each button's thread sewn in a " + (st.key === "x" ? "X" : st.key) + " pattern (" + st.look + ")" : "";
    return `Layout: one landscape presentation sheet on a clean white background with four panels, like a tailor's lookbook. Only the vest appears: ${VEST_ONLY_RULE}.
Left side, two tall panels side by side, each showing the WHOLE vest at its natural, real-life proportions (never squeezed narrow, stretched tall or cropped): (1) the vest front view, buttoned, with the inside of the vest's back lining visible through the neck opening; (2) the vest back view.
Right side, two square close-up panels stacked: (3) a close-up of the vest's front buttons and buttonholes${stitchNote}; (4) a close-up of the lower front of the vest showing a lower pocket, the bottom edge and the fabric texture.`;
  }
  const insideStyle = (spec.match(/^Inside Pocket Style: (.+)$/m) || [])[1] || "";
  const inside = (OPTION_LOOKS["Inside Pocket Style"] || {})[insideStyle];
  const insideNote = insideStyle === "No Inner Pockets"
    ? " (the jacket has NO inside pockets; the lining is plain)"
    : " (the inside pockets are horizontal welt pockets sewn on the INSIDE of the jacket, in the lining and facing, never on the outer fabric" +
      (inside ? "; " + inside : "") + ")";
  const cuff = (spec.match(/^Buttons On Sleeve Cuff: (.+)$/m) || [])[1] || "";
  const cuffStyle = (spec.match(/^Sleeve Cuff Styles: (.+)$/m) || [])[1] || "";
  const lapelStyle = (spec.match(/^Lapel Style: (.+)$/m) || [])[1] || "";
  const diamond = lapelStyle === "Diamond Lapel" ? " (" + DIAMOND_SHORT + ")"
    : lapelStyle === "Arc Lapel" ? " (" + ARC_SHORT + ")" : "";
  const chestPocket = (spec.match(/^Chest Pocket: (.+)$/m) || [])[1] || "";
  const chestNote = CHEST_NOT[chestPocket] ? " (chest pocket: " + CHEST_NOT[chestPocket] + ")" : "";
  const backPocket = (OPTION_LOOKS["Back Pocket Style"] || {})[(spec.match(/^Back Pocket Style: (.+)$/m) || [])[1] || ""];
  const backWaist = (OPTION_LOOKS["Back Waist Shape"] || {})[(spec.match(/^Back Waist Shape: (.+)$/m) || [])[1] || ""];
  const backNote = [backWaist, backPocket].filter(Boolean).map((t) => "; " + t).join("");
  const cuffCount = cuffCountText(spec) ? " (" + cuffCountText(spec) + ")" : "";
  const st = stitchChoice(spec);
  const stitchNote = st ? ", with each button's thread sewn in a " + (st.key === "x" ? "X" : st.key) + " pattern (" + st.look + ")" : "";
  const slant = (/slant/i.test(cuff) ? " (the buttonholes are SLANTED: " + SLANT_HOLES + ")" : "") +
    (/slant/i.test(cuffStyle) ? " (" + SLANT_VENT + ")" : "");
  const vents = (OPTION_LOOKS["Back Vents"] || {})[(spec.match(/^Back Vents: (.+)$/m) || [])[1] || ""];
  const ventNote = vents ? " showing the vents (" + vents + ")" : "";
  const lower = (spec.match(/^Lower Pockets: (.+)$/m) || [])[1] || "";
  const lowerLooks = (OPTION_LOOKS["Lower Pockets"] || {})[lower];
  const hipNote = (lowerLooks ? " (" + lowerLooks + ")" : "") + (/Slant/.test(lower) ? " (" + SLANT_HIP + ")" : "");
  // The pen and waist pockets are inside the wearer's left front, so that one
  // is folded open, unless the monogram is inside the right one (MONO_PANELS).
  const openRight = /^Monogram[^:\n]*: .*Right Inside Pocket/m.test(spec);
  const insideView = openRight && insideStyle !== "No Inner Pockets"
    ? "the wearer's RIGHT front is the open one: exactly ONE horizontal inside welt pocket at chest height, cut into a horizontal band of suit fabric (about 7 cm tall, rounded corners) that runs inward from the facing, with lining above and below the band, thin lips of the lining fabric edging the pocket, and a small pointed tab of lining with one button closing it" +
      (insideStyle === "Fashion Inner Pocket" ? "; and ONE more horizontal welt pocket at waist height, in the lining" : "")
    : "the wearer's LEFT front is the open one: " + (INSIDE_VIEW[insideStyle] || INSIDE_VIEW["Regular Inner Pocket"]);
  const zip = ankleZipper(spec);
  const openNote = ". The front that stays closed shows exactly the same outside pockets as that side of the front view (its hip pocket" +
    (/Slant/.test(lower) ? ", on the same diagonal as in the front view" : "") + ", plus the ticket pocket or chest pocket if that side has one" +
    ") and nothing else: no tab, button or extra pocket on the outside. The folded-open front shows its inside: " + insideView + ". No other pockets, tabs or buttons anywhere on the lining";
  return jacketOnly
    ? `Layout: one landscape presentation sheet on a clean white background with six panels in two rows, like a tailor's lookbook.
Top row, about two thirds of the sheet's height, three equal panels side by side, each about one third of the sheet wide and each showing the WHOLE jacket from shoulders to hem at its natural, real-life proportions (a normal jacket is about three quarters as wide as it is tall, sleeves included): never squeezed narrow, stretched tall or cropped. (1) the jacket front view on an invisible ghost mannequin, buttoned${diamond}${chestNote}, with the inside of the jacket visible inside the neck opening; (2) the jacket back view${ventNote}; (3) the jacket front view with one front edge folded open to show the inside of the jacket and the inside pocket${openNote}.
Bottom row, three equal close-up panels side by side: (4) a close-up of the closed sleeve cuff, outer fabric only, showing the cuff buttons${stitchNote} and buttonhole stitching${cuffCount}${slant}; (5) a close-up of the lapel and chest showing the lapel shape${diamond}, the lapel buttonhole, chest pocket${chestNote} and fabric texture; (6) a close-up of the lower front of the buttoned jacket showing both hip pockets${hipNote}.`
    : `Layout: one landscape presentation sheet on a clean white background with ${zip ? "six" : "five"} panels, like a tailor's lookbook.
Left side, three tall panels side by side, each garment at its natural, real-life proportions (never squeezed narrow or stretched tall): (1) the full suit front view (jacket and trousers) on an invisible ghost mannequin, jacket buttoned${diamond}${chestNote}, with the inside of the jacket visible inside the neck opening; (2) the full suit back view${ventNote}, where ${BACK_POCKETS_HIDDEN}. In both full suit views the trousers are ${TROUSER_LENGTH}; (3) a close-up of the BACK of the trousers, cropped from just above the waistband down to just below the seat, showing the back waistband and the centre back seam where it meets the waistband, the belt loops and the back pockets${backNote}.
Right side, ${zip ? "three" : "two"} square close-up panels stacked: (4) a close-up of the closed jacket sleeve cuff, outer fabric only, showing the cuff buttons${stitchNote} and buttonhole stitching${cuffCount}${slant}; (5) a close-up of the front of the trouser waistband, fully closed and fastened, showing how the waistband closes (its exact style is given in the rules below), the belt loops and front pocket, cropped at mid-thigh with the full-length trouser legs running on out of the bottom of the frame (this panel shows only the waist and upper legs of the same long trousers)${zip ? "; (6) a close-up of ONE trouser leg bottom at the ankle, plain hem, no shoe or foot, seen from the " + (zip === "inside" ? "INSIDE of the leg (the inseam side)" : "OUTSIDE of the leg (the side-seam side)") + ", showing the short closed zipper (about 12 cm) running straight up the seam from the hem, its slim tape and small pull matching the fabric" : ""}.`;
}

// How many buttons each sleeve cuff has (0 if unknown). The image model kept
// adding one (five chosen, six drawn), so the count is stated everywhere.
// It also drew six buttons beside five buttonholes, so the buttonhole count
// is tied to the button count (one buttonhole per button).
function cuffButtonCount(spec: string): number {
  const cuff = (spec.match(/^Buttons On Sleeve Cuff: (.+)$/m) || [])[1] || "";
  const m = cuff.match(/\d/);
  return m ? Number(m[0]) : 0;
}
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight"];
function cuffCountText(spec: string): string {
  const n = cuffButtonCount(spec);
  if (!n) return "";
  const cuff = (spec.match(/^Buttons On Sleeve Cuff: (.+)$/m) || [])[1] || "";
  const what = /button ?less/i.test(cuff) ? "stitched buttonholes (no buttons)" : "buttons";
  const count = Array.from({ length: n }, (_, i) => i + 1).join(", ");
  const holes = what === "buttons"
    ? ". Each button has exactly ONE buttonhole running from it, so there are also EXACTLY " + n + " buttonholes: the same number of buttons and buttonholes (" + n + " and " + n + "). Every button, including the lowest one, has its own buttonhole, and there is never a button without a buttonhole or a buttonhole without a button"
    : "";
  return "EXACTLY " + n + " (" + NUMBER_WORDS[n].toUpperCase() + ") cuff " + what + " on EACH sleeve, counted from the bottom: " + count + holes + (holes ? bottomAccentText(spec, n) : "") + ". Count them before finishing: 1, 2, 3" + (n > 3 ? ", " + Array.from({ length: n - 3 }, (_, i) => i + 4).join(", ") : "") + " and STOP: " + (holes ? "button " : "buttonhole ") + n + " is the TOP one" + (holes ? ", and the row of " + n + " buttons covers only the lower part of the sleeve close-up with plain fabric above it" : "");
}

// "Bottom Sleeve Buttonhole": the contrast buttonhole was drawn with a button
// of its own (six buttons for five), so the buttonholes are listed one by one
// with their thread colors, the lowest one in the contrast thread.
function bottomAccentThread(spec: string): string {
  if (!/^Which Buttonholes Get the Color: Bottom Sleeve Buttonhole$/m.test(spec)) return "";
  const thread = ((spec.match(/^Front & Sleeve Buttonhole Color: (.+)$/m) || [])[1] || "").replace(/\s*\(.*$/, "");
  return thread && !/match/i.test(thread) ? thread : "";
}
function bottomAccentText(spec: string, n: number): string {
  const thread = bottomAccentThread(spec);
  if (!thread) return "";
  const hex = (spec.match(/^Front & Sleeve Buttonhole Color: .*?(#[0-9a-f]{6})/im) || [])[1];
  const color = thread + (hex ? " (" + hex + ")" : "");
  const upper = n === 2 ? "button 2's buttonhole is" : "the buttonholes of buttons 2 to " + n + " are";
  return ". Thread colors, counting up from the cuff edge: button 1 (the lowest) has its buttonhole stitched in the contrast thread " + color + "; " + upper +
    " stitched in thread matching the fabric. So there are " + n + " buttons and " + n + " buttonholes in total, of which exactly one (button 1's, under button 1) is " + thread +
    ". The " + thread + " buttonhole belongs to button 1 and is not counted on top of the " + n;
}

// How slanted cuff buttonholes look in the catalog drawings. The image model
// keeps drawing them horizontal, so this is repeated in the layout, the
// reference-image notes and the rules.
const SLANT_HOLES =
  "each cuff buttonhole is a narrow stitched slit that starts at its button and runs inward across the sleeve, TILTED about 35 degrees upward (its far end clearly higher than the end at the button), all slits parallel, like a ladder of diagonal dashes; never horizontal and never vertical";

// The "With Slant Buttons" cuff styles: the buttons themselves sit on a slant.
const SLANT_VENT =
  "the sleeve vent is DIAGONAL and the cuff buttons climb along it in a slanted line: the lowest button sits furthest toward the middle of the sleeve and each higher button sits a little further toward the sleeve's back seam, following the diagonal vent edge, so the row of buttons leans at a clear angle instead of standing in a straight vertical column";

// The diamond lapel in a few words, for the panel descriptions. The image
// model kept drawing it as a notch or peak lapel.
const DIAMOND_SHORT =
  "both lapels are DIAMOND lapels, a cross between a shawl and a peak lapel: one continuous piece from the neck with no notch, like a shawl, coming to one sharp outward point in the upper third, like a peak, so each lapel is a tall kite shape";

// The arc lapel in a few words, for the panel descriptions. With only the
// option text the model drew an ordinary tapered shawl (Daniel, 2026-11-11).
// The bottom closure of the arc lapel, from Daniel's reference photo
// (2026-11-11: "make sure it only focuses on the bottom closure").
const ARC_CLOSURE_LOOK =
  "each lapel ends in a soft ROUNDED bottom, like the end of a spoon, instead of a point; the lapel's outer edge rounds off just above the button and curls in toward the button in a smooth S-shaped curve, so the lapel edge visibly turns and meets the front edge at the button instead of running straight down into it.";

const ARC_SHORT =
  "both lapels are ARC lapels, NOT plain shawl lapels: a shawl collar with no notch whose opening is a deep V, but each lapel is shaped like a long TONGUE with a BLUNT ROUNDED END, not like a tapering crescent. Only in the last short stretch does the lapel's outer edge turn through a tight round bend (like the end of a tongue or a butter knife) and run almost SIDEWAYS, close to horizontal, in to the top button. So the two lapels end side by side as two wide rounded lobes that meet at the button, and the outer edges of the two lapels together draw a wide round-bottomed shape that dips to a small point at the button, like the bottom of a heart turned upside down or a curly bracket lying on its side. The lapel's outer edge does NOT run as one long diagonal line into the jacket's front edge and the lapel does NOT taper to a thin point";

// What each lapel must NOT look like. Notch is here too: with nothing said,
// the model drew double-breasted jackets with peak lapels.
const LAPEL_NOT: Record<string, string> = {
  "Notch Lapel": "It is NOT a peak lapel: the lapel tip does NOT point up toward the shoulder and has NO sharp upward point; a clear open V-shaped gap separates the collar from the lapel. This holds even on a double-breasted jacket, which here has NOTCH lapels, not the peak lapels double-breasted suits often have.",
  "Peak Lapel": "It is NOT a notch lapel: the lapel points sharply UP toward the shoulder.",
  "Semi-Notch Lapel": "It is NOT a peak lapel: the lapel tip does NOT point up; a small V-shaped notch separates the collar from the lapel.",
  "Fish Mouth Lapel": "It is NOT a peak or semi-peak lapel: the lapel's top edge is level and its corner does NOT rise toward the shoulder. It is NOT a classic notch lapel either: the top edge does NOT slope downward and the opening is a narrow wedge, not a wide step. The corner is crisp, never rounded. This holds even on a double-breasted jacket, which here has FISH MOUTH lapels, not the peak lapels double-breasted suits often have. Copy the lapel line drawing exactly.",
  "Semi-Peak Lapel": "MOST IMPORTANT: it is NOT a notch lapel. A notch lapel has a flat or downward-sloping top edge and a blunt, squared tip with a wide step-shaped gap below the collar; this lapel has neither: its top edge slopes UP and finishes in a sharp point. It is also NOT a full peak lapel: the point stays lower and shorter and does not reach up to the collar or shoulder. Copy the lapel line drawing exactly.",
  Shawl: "It is NOT a notch or peak lapel: there is no notch, no corner and no gap anywhere along the edge.",
  "Arc Lapel": "It is NOT a notch or peak lapel: there is no notch, no corner and no gap anywhere along the edge. It is NOT a plain shawl collar: on a plain shawl the lapel edge glides smoothly and invisibly into the front edge in one unbroken line and the lapel narrows steadily to a thin sharp point; that is WRONG here. Here each lapel ENDS VISIBLY at the button in a blunt rounded end, like the end of a tongue, its edge bending round and running sideways into the button. It is NOT a U, oval or horseshoe: the opening is a V and only the last short bit of each lapel edge curves.",
  "Diamond Lapel": "It is NOT a notch lapel (no notch or V-cut anywhere), NOT an ordinary peak lapel (no separate collar and no gap above the point) and NOT a fully rounded shawl (the edges are straight and the point is sharp). It is NOT an oversized or extra-wide lapel.",
};

// The details the image model most often gets wrong, put at the very TOP of
// the final prompt (it pays most attention to the start), and repeated in
// the strict rules at the end.
// Double-breasted jackets came out far too long (hem well below the sleeve
// ends, like an overcoat). They are cut the same length as single-breasted.
const JACKET_LENGTH =
  "a standard suit-jacket length, exactly like a normal single-breasted suit jacket: the hem ends just below the seat, about level with the ends of the sleeves when the arms hang straight; never longer, never a long coat, frock coat or overcoat length";

// 2026-12-07 (Daniel): the full suit back view drew the trouser back pockets
// and their buttons below the jacket hem, around knee height, with a stretched
// rise and short legs. On a real suit the jacket hem covers the seat, so the
// back pockets (just under the waistband) are hidden under the jacket; they
// only show in the trousers back close-up.
const BACK_POCKETS_HIDDEN =
  "the jacket hem covers the seat, so the trouser back pockets (which sit just under the waistband, at the top of the seat) are HIDDEN under the jacket and NOT visible; below the jacket hem the trouser legs are plain, with only the crease, and never show a pocket, flap or button on the back of the thighs or at the knee";

// Trousers came out far too long in the full suit views (endless legs under a
// short jacket). Real suit trousers below the jacket hem are a little SHORTER
// than the jacket itself, collar to hem.
const TROUSER_LENGTH =
  "a normal, real-life suit-trouser length: the legs below the jacket hem are slightly SHORTER than the jacket itself measured from collar to hem (about 4/5 of it), and the hems end at the ankle where the top of a shoe would be, with at most a slight break. Never stretch the legs to fill a tall panel: keep the whole suit at real human proportions and leave white space above and below it instead";

// 2026-11-15: an Arrow (No Button/Hole) tab drew short, stopping before the
// fly edge, and the fly stitching read like a pocket opening. Real men's
// trousers close left over right: the wearer's left (viewer's RIGHT in a
// front view) is the top layer, so its waistband carries the tab across to
// the viewer's left and the fly's J-stitching sits on the viewer's right of
// the fly edge (matches the catalog drawings pants-wext-new-*.jpg).
const TROUSER_FLY =
  "The fly: its folded front edge is ONE straight vertical line at the exact centre front, running down from the bottom of the waistband to just above the crotch. The fly's topstitching is a single thin line of stitching about 3.5 cm to the VIEWER'S RIGHT of that edge (the wearer's left), running straight down and curving in at the bottom to meet the edge in a J shape about 18 cm below the waistband. It is only stitching on flat, closed fabric: never an opening, slit, welt or pocket, and there is no fly stitching on the viewer's left of the edge";

function trouserClosureText(ext: string): string {
  const noButton = /no button/i.test(ext);
  const overlap = "The waistband closes left over right like real men's trousers: the half of the waistband on the VIEWER'S RIGHT (the wearer's left) is the top layer and ";
  const tabBody = " The tab is part of the waistband itself: exactly the same height, its top and bottom edges running on in one line with the waistband's, lying flat on top of the waistband half on the viewer's left (which runs on underneath it).";
  const button = noButton
    ? " NO button and NO buttonhole anywhere on the tab or the waistband front (it fastens with a hidden hook inside)."
    : " One button sits on the tab about 2 cm in from its tip, fastening it.";
  const shortTab = (shape: string) =>
    overlap + "continues past the centre front as a short tab (about 5 cm) pointing to the VIEWER'S LEFT, ending in " + shape +
      ". The tip ends about 2.5 cm to the viewer's left of the fly edge, so the fly edge starts directly UNDER the tab, never beside or past its tip." + tabBody + button;
  const longTab = (shape: string) =>
    overlap + "continues right across the front, past the centre front and past the front belt loop on the VIEWER'S LEFT, ending near the viewer's left hip (the wearer's right) in " + shape +
      ", fastened by one button there. Nothing fastens at the centre front; the fly edge starts directly under this long band." + tabBody;
  let closure = "";
  if (/no waistband|string/i.test(ext)) {
    closure = "There is NO separate waistband band and NO extension tab: the top edge of the trousers is a soft gathered drawstring waist, with a fabric drawstring tied in a small bow at the centre front above the fly. No button at the waist.";
  } else if (/centered|square waistband/i.test(ext)) {
    closure = "There is NO extension tab: the two halves of the waistband meet edge to edge in a straight vertical seam exactly at the centre front, directly above the fly edge. No button or buttonhole is visible on the waistband.";
  } else if (/long round/i.test(ext)) {
    closure = longTab("a ROUNDED tip");
  } else if (/square.*long/i.test(ext)) {
    closure = longTab("a straight, SQUARE-cornered end");
  } else if (/arrow/i.test(ext)) {
    closure = shortTab("a POINT like an arrowhead (two straight edges meeting at a point, not square, not rounded)");
  } else if (/square/i.test(ext)) {
    closure = shortTab("a straight, SQUARE-cornered end (not pointed, not rounded)");
  } else if (/round/i.test(ext)) {
    closure = shortTab("a ROUNDED end (not pointed, not square)");
  }
  return (closure ? closure + " " : "") + TROUSER_FLY;
}

// The image model drew a besom chest pocket as a stack of piped lines above a
// second, separate welt slit. There is only ever one chest pocket.
const BESOM_CHEST_NOT =
  "There is exactly ONE chest pocket opening on the jacket: never stack a second slit, welt or pocket above or below it, and draw no extra stitched lines around it";

// The chest pocket kept coming out as the wrong type (a single besom drawn
// as a raised welt, etc.), so every option says what it must NOT look like,
// and a close-up crop of its catalog drawing is sent as a reference.
const CHEST_NOT: Record<string, string> = {
  "Normal Pocket": "It is a WELT pocket: a flat rectangular strip of the suit fabric about 2.5 cm tall with straight parallel top and bottom edges, stitched down at both short ends. It is NOT a thin besom slit, NOT a curved boat-shaped welt, NOT a patch pocket and has NO flap",
  "Boat Shape Pocket": "It is a WELT pocket about 2.5 cm tall whose bottom edge CURVES gently down in the middle like a boat hull (the top edge is straight). It is NOT a straight rectangular welt, NOT a thin besom slit, NOT a patch pocket and has NO flap",
  "Besom Pocket": "It is NOT a welt pocket: there is NO raised rectangular strip or box of fabric. The whole pocket reads as one thin slit edged by TWO slim piped lips (one above and one below the opening, touching), under 1 cm tall in total. It is NOT a patch pocket and has NO flap",
  "Patch Pocket No Flap": "It is a PATCH pocket: a separate piece of the suit fabric sewn ON TOP of the chest, about 11 cm wide and 12 cm tall, open along its straight top edge, with ROUNDED bottom corners and visible edge stitching. It is NOT a welt or besom pocket and has NO flap",
  "No Pocket": "There is NO chest pocket of any kind: no welt, no slit, no patch, no pocket square; the left chest is plain fabric",
};
const CHEST_REF: Record<string, string> = {
  "Normal Pocket": "./assets/jacket-chestref-normal.jpg",
  "Boat Shape Pocket": "./assets/jacket-chestref-boatshape.jpg",
  "Besom Pocket": "./assets/jacket-chestref-doublebesom.jpg",
  "Patch Pocket No Flap": "./assets/jacket-chestref-patchnoflap.jpg",
};

// Flat welt hip pockets kept coming out as flap pockets.
const WELT_NOT_FLAP =
  "single WELT pockets, NOT flap pockets and NOT besom slits: on each hip a clearly visible but THIN rectangular welt strip of the suit fabric, only about 2 cm tall and 15 cm wide (about one-seventh as tall as it is wide, less than half the height of a pocket flap), stands UP from the pocket opening (the opening is along its top edge) and is sewn flat to the jacket along its bottom edge and both short ends (no free hanging edge anywhere), exactly like a classic suit breast welt pocket only lower; nothing hangs down over the opening, there is no flap and no shadow under a flap, and it is never a thin slit edged by piped lips";
// The Flat Welt hip pockets were described as "like the chest pocket", so on a
// jacket with a besom chest pocket the model drew besom hip pockets too.
function weltHipNote(spec: string): string {
  const chest = (spec.match(/^Chest Pocket: (.+)$/m) || [])[1] || "";
  return /Normal Pocket|Boat Shape/.test(chest) ? "" :
    " This jacket's chest pocket is a different style (" + (chest || "none") + "); do NOT copy it for the hip pockets: the hip pockets have the raised welt strip, the chest pocket does not";
}

// Slanted hip pockets came out level (straight flaps) even with the old
// "end nearest the front buttons higher" wording and a 17 degree reference,
// so the slant is now described as it looks in the picture ('/' and '\\').
// The reference is always the website's own graphic (Daniel's rule), cropped
// to the hip pockets and enlarged: assets/jacket-hipref-*, made by
// scripts/hipref_crop.py from assets/jacket-lowerpocket-new-*.
const SLANT_HIP =
  "the hip pockets are cut on a clear DIAGONAL, never level: in the front view the pocket on the LEFT of the picture rises from left to right (like '/') and the pocket on the RIGHT of the picture falls from left to right (like '\\'), so each pocket's end nearest the front buttons is clearly HIGHER than its end at the side seam and the two pockets lean in toward the buttons like the two sides of a wide upside-down V. Each opening (and its flap, if it has one) is tilted about 20 degrees, a slant obvious at a glance, like hacking pockets";
// The ticket pocket: which side, how big and what kind, from the option name.
function ticketText(lower: string): string {
  if (!/Ticket/.test(lower)) return "";
  const kind = /Flap Ticket/.test(lower)
    ? "a smaller flap pocket with its own flap, a two-thirds-size copy of the hip pocket"
    : /Besom Ticket/.test(lower)
    ? "a double-besom slit (TWO thin piped lips, touching) with no flap"
    : "a single-besom slit (ONE thin piped lip) with no flap";
  return "there is exactly ONE ticket pocket, on the wearer's RIGHT side only (the LEFT side of the picture), about 4 cm directly above that hip pocket, about two thirds as wide as it, with its outer end lined up over the hip pocket's outer end" +
    (/Slant/.test(lower) ? " and tilted at the same slant, parallel to it" : "") +
    ". The ticket pocket is " + kind + (/Patch/.test(lower) ? " (it is NOT a patch pocket)" : "") +
    ". The wearer's left side has only its hip pocket, no ticket pocket";
}
const HIP_REF: Record<string, string> = {
  "Besom Slant Pocket": "./assets/jacket-hipref-dbslant.jpg",
  "Slant Flap Pocket": "./assets/jacket-hipref-slantflap.jpg",
  "Slant Flap + Besom Ticket": "./assets/jacket-hipref-slantflapdbt.jpg",
  "Slant Flap + Flap Ticket Pocket": "./assets/jacket-hipref-slantflapft.jpg",
  "Besom + Besom Ticket": "./assets/jacket-hipref-dbdbt.jpg",
  "Flap Pockets + Besom Ticket": "./assets/jacket-hipref-dbwflapdbt.jpg",
  "Flap Pockets + Flap Ticket Pocket": "./assets/jacket-hipref-flapft.jpg",
  "Patch Pocket + Besom Ticket": "./assets/jacket-hipref-patchdbt.jpg",
  "High-Back Patch + Besom Ticket": "./assets/jacket-hipref-patchhighbackdbt.jpg",
  // Daniel 2026-11-29: pointed flaps came out square.
  "Diamond Flap": "./assets/jacket-hipref-diamondflap.jpg",
  "Diamond Flap With Buttons": "./assets/jacket-hipref-diamondflapbtn.jpg",
};
// Pointed ("Diamond") hip pocket flaps: the model kept drawing plain square
// flaps (Daniel 2026-11-29), so this is spelled out in KEY DETAILS too.
const POINTED_FLAP = "each hip pocket flap is POINTED: its top edge is straight and level, its two short sides are straight and vertical, and its BOTTOM edge is NOT straight: it slopes down from both lower corners to ONE clear point at the middle of the flap, like the bottom of a shield or an upside-down very wide, flat triangle (the point hangs about 1.5 cm below the corners). Never a plain rectangular flap with a straight bottom edge";

// "Match Suit Fabric" lining: the spec says "Lining: matched to the fabric
// color (approx. color #...)" and no lining swatch is sent, so the model
// invented paisley or jacquard linings. Daniel wants a plain solid lining.
function liningMatchesFabric(spec: string): boolean {
  return !/^Facing Style: No Lining/m.test(spec) && /^Lining: (matched to the fabric color|Match Fabric)/im.test(spec);
}
// Prints linings (the "Prints" group, 2026-11-08: illustrated scenes, collages, maps, botanical
// paintings; added 2026-11-06): the name alone ("Hollywood Map", "Menswear
// Atelier") could be drawn as anything, so the model must copy the swatch.
const ARTISTIC_PRINT_LINING = "a PRINTED artistic lining with an illustrated all-over picture print (scenes, animals, collage, botanical painting, watercolor or map, as in the lining swatch photo): copy the lining swatch exactly, with the same motifs, colors and a small repeat scale on the lining inside the jacket; it is NOT a plain, paisley or jacquard lining";
// Stripes and Dots & Geometric linings (2325 Stylish Addition book, 2026-12-28).
const STRIPE_LINING = "a STRIPED lining: thin parallel stripes running straight up and down the lining, exactly as in the lining swatch photo (same stripe colors, widths and spacing, same background color) at a small, real-life scale; it is NOT plain, paisley or jacquard, and the stripes are ONLY on the lining inside the jacket, never on the suit fabric";
const GEOMETRIC_LINING = "a lining with a small, evenly repeating motif (dots, diamonds, squares or medallions, like a necktie print), exactly as in the lining swatch photo (same motif, colors, spacing and background color) at a small, real-life scale; it is NOT plain or paisley, and the motif is ONLY on the lining inside the jacket, never on the suit fabric";
const PLAIN_MATCH_LINING = "a PLAIN, SOLID-COLOR lining in one single color matching the suit fabric's color (the same shade or a slightly lighter or darker tone of it), smooth and slightly lustrous like satin/bemberg; absolutely NO pattern, print, paisley, jacquard, stripes, dots, texture motif or design of any kind on it";

// Buttons. The spec line is "Button Color: <name> (<material> button,
// approx. color #...)" and the button photo is sent as the "button" swatch.
// With only a one-line "match the swatch" note the model drew generic flat
// plastic buttons (a mother-of-pearl shell button came out matte gray), and
// the averaged hex (photo highlights and shadows mixed) pulled the color off.
// So the material is described in words, the photo is called out as the
// exact button, and every button on the suit must be that same button.
//
// Every button in the shop, described in words from its photo
// (assets/button-photo-<code>.jpg), keyed by the customer-facing name used in
// the "Button Color:" spec line. The averaged hex in that line is often off
// (Rust-Flecked Navy averages to brown and was drawn as plain brown buttons),
// so the base color, any flecks or streaks, the finish, the rim and anything
// unusual (embossing, odd holes) are spelled out here, next to the photo.
// When a button is added or renamed in catalog.js, add or rename it here too.
const BUTTON_LOOKS: Record<string, string> = {
  // Black
  "Matte Coal": "solid charcoal-black with a flat MATTE face, no streaks and no raised rim", // KG221
  "Feathered Onyx": "glossy black with ONE feathery off-white and amber-brown streak fanning out from the center toward the lower edge; the rest is plain black; raised rim", // KSZ424
  "Horn Ebony": "glossy black horn with dark reddish-brown tortoiseshell mottling around the rim and a dished black center; raised rim", // KNJ033
  "Satin Jet": "satin jet black with a wide raised rim and a single thin white hairline crack-like streak across the lower face", // KNJ013
  "Dark Horn Onyx": "black with a smoky, translucent gray-brown mottled center inside a raised glossy black rim", // KSZ260
  "Misted Jet": "glossy black with a cloudy gray-green misty haze across one side of the face; no raised rim", // KSZ263
  "Polished Jet": "solid jet black, satin finish, with a wide flat raised rim around a recessed center; no streaks", // KNJ075
  "Smoky Raven": "solid jet black, flat satin face, no rim and no streaks", // KNJ076
  "Glossy Ebony": "solid black with a smooth, plain satin face, no raised rim, no streaks and NO visible holes on the face (a shank button)", // KNJ077
  "Classic Jet": "solid jet black, satin finish, with a slim raised rim; no streaks", // KNJ078
  "Refined Ebony": "very dark brown-black horn with faint reddish-brown tortoiseshell mottling near one edge, satin finish, slim rim; TWO holes", // KNJ068
  "Marbled Jet": "near-solid jet black, satin finish, with a flat raised rim", // KNJ072
  "Polished Raven": "black horn with a band of fine silvery-gray speckled streaks across the lower left of the face, satin finish", // KNJ080
  "Marbled Raven": "glossy black with a raised rim and a faint pale streak; reads as solid black", // KNJ084
  "Rich Coal": "high-gloss jet black with a thick raised rim and a deep dished center", // KG224
  "Classic Onyx": "high-gloss jet black with a thick, rounded raised rim and a deep dished center", // KG238
  "Refined Coal": "solid black with a flat MATTE face and no raised rim", // KG244
  "Antique Ebony": "solid black with a flat MATTE face and no raised rim", // KG226
  "Rich Jet": "glossy black with faint gray horn-like streaks near the edge; no raised rim", // KSZ428
  "Marbled Onyx": "black center inside a smoky, translucent gray raised rim", // KSZ431
  "Rich Raven": "glossy black with ONE feathery white-gray streak across the center; raised rim", // KSZ423
  "Glossy Jet": "brownish-black with smoky taupe-gray marbling in the center; raised rim", // KSZ433
  "Glossy Onyx": "high-gloss solid black with a wide raised rim; no streaks", // KNJ030
  "Glossy Coal": "glossy black with a deep CRIMSON-RED swirl inside the face; raised black rim", // KNJ023
  "Rich Onyx": "glossy black with a deep NAVY-BLUE swirl near the center; raised black rim", // KNJ024
  "Antique Onyx": "glossy black with an embossed snakeskin / net texture of fine raised lines across the face", // KNJ036
  "Smoky Coal": "matte black with a wide flat raised rim around a dished center", // KNJ011
  "Classic Coal": "high-gloss black with a faint blue-black sheen; raised rim", // KG197
  "Antique Coal": "glossy very dark olive-brown-black with fine wavy wood-grain ring lines across the face; raised rim", // KG199
  "Refined Jet": "glossy black with a small amber-orange streak near the lower left edge and FOUR DIAMOND-SHAPED (square, turned 45 degrees) holes; raised rim", // KSZ199
  // Navy
  "Streaked Midnight Navy": "deep midnight navy, almost black, with feathery lighter blue streaks around the holes; glossy, raised rim", // KSZ425
  "Textured Navy": "deep navy shell button: a finely knurled crosshatch-textured navy center inside a glossy, iridescent blue-green pearly rim", // KB021
  "Rust-Flecked Navy": "a deep NAVY BLUE button (very dark, almost black navy; its main color is navy, NOT brown) with a smooth satin face, no raised rim, and ONE soft, cloudy RUST-ORANGE / COPPER fleck patch on one side of the face beside the holes; the rest of the face is plain dark navy", // KG206
  "Deep Navy": "solid deep navy blue, satin finish, with a wide flat face and a small recessed center; no streaks", // KG191
  "Marbled Dusk Navy": "solid medium-deep navy blue with a satin finish and a slim raised rim; no streaks", // KSZ439
  "Classic Midnight Navy": "glossy navy blue with lighter blue-gray cloudy marbled swirls across the face; no raised rim", // KSZ262
  // Gray
  "Marbled Charcoal Gray": "charcoal-gray horn with lighter gray streaks across the face; raised rim", // KNJ070
  "Glossy Dove Gray": "dark gray-green iridescent mother-of-pearl face inside a thin black rim edge", // KB285
  "Refined Steel Gray": "silver-gray iridescent mother-of-pearl with a wide raised rim", // KB289
  "Rich Dove Gray": "dark smoky gray-brown with soft marbling; raised rim", // KG239
  "Marbled Dove Gray": "soft blue-gray with a misty lighter gray cloud through the center; satin, no raised rim", // KSZ455
  "Polished Charcoal Gray": "dark charcoal gray, glossy, with a raised rim and large dark holes", // KSZ448
  "Refined Smoke Gray": "dark smoky gray-black with a satin finish and a slim raised rim", // KNJ052
  "Antique Dove Gray": "dark gray mother-of-pearl with wavy silvery-white rippled bands across the face", // KB111
  "Smoky Dove Gray": "smoky gray mother-of-pearl with wavy silvery rippled bands and a soft sheen", // KB1112
  "Antique Slate Gray": "slate-gray mother-of-pearl with a lustrous, wavy pearly sheen in soft gray and lavender tones", // KB151
  "Rich Slate Gray": "dark slate mother-of-pearl, smoky gray-green with an iridescent sheen and a darker raised rim", // KB026
  "Smoky Slate Gray": "silvery gray mother-of-pearl center inside a wide pale lavender-gray raised rim; the center holes are DIAMOND-shaped", // KB027
  "Classic Smoke Gray": "dark smoky iridescent mother-of-pearl center inside a lighter silver-gray raised rim", // KB011
  "Classic Charcoal Gray": "pale silver-gray iridescent mother-of-pearl with a wide raised rim", // KB029
  "Glossy Smoke Gray": "pale silver-gray mother-of-pearl center inside a thin dark blue-gray rim edge", // KB030
  "Anchor Slate Gray": "slate blue-gray with an EMBOSSED ANCHOR motif across the face (the holes sit in the anchor's middle) and wavy grain lines; satin", // KG109
  "Refined Charcoal Gray": "glossy black-and-white smoky marbled horn look: dark charcoal with a lighter gray swirl, inside a raised rim", // KSZ257
  "Rich Smoke Gray": "medium gray with a rough, stone-like brushed texture and fine white speckles; no raised rim", // KSZ298
  "Smoky Charcoal Gray": "dark charcoal gray covered in fine white speckles like granite; no raised rim", // KSZ299
  "Smoky Pearl Gray": "smoky iridescent mother-of-pearl center inside a wide brown-gray rim", // KB272
  "Black-Rim Pearl Gray": "iridescent gray-green mother-of-pearl center inside a wide BLACK rim", // KB273
  "Silver Pearl Gray": "silvery iridescent mother-of-pearl center inside a wide darker smoky-gray rim", // KB274
  "Soft Dove Gray": "soft mid gray with faint wavy lighter grain swirls; satin, no raised rim", // KG241
  "Pale Silver Gray": "very pale silver-white gray, smooth satin, almost white; no streaks", // KSZ435
  "Smoky Shell Gray": "smoky gray-brown mother-of-pearl with a soft sheen and a raised rim", // KB001
  "Scalloped Gray": "dark green-gray iridescent mother-of-pearl center ringed by a carved SCALLOPED border of small notches around the rim", // KB023
  "Silver Shell Gray": "pale silvery-white iridescent mother-of-pearl with a raised rim", // KB279
  "Abalone Gray": "silver-gray abalone shell with wavy rippled pearly bands and hints of pink and violet iridescence", // KB115
  // Blue, Purple, Green
  "Marbled Powder Blue": "pale powder-blue / silver-blue mother-of-pearl with a soft pearly sheen and a raised rim", // KB280
  "Classic Sky Blue": "pale sky-blue and silver abalone-like mother-of-pearl with wavy rippled bands", // KB114
  "Pearl Mauve Purple": "iridescent mauve-pink-purple mother-of-pearl center inside a thin dark rim", // KB286
  "Deep Plum Purple": "glossy deep plum / aubergine purple with a pearly sheen and a raised rim", // KB016
  "Olive Green": "glossy dark OLIVE GREEN (khaki-olive, not brown) with fine wavy wood-grain ring lines across the face", // KG198
  "Deep Teal Green": "solid deep teal / petrol green with a smooth matte-satin face and no raised rim", // KG243
  // Brown
  "Smoky Mocha Brown": "dark smoky mocha-brown mother-of-pearl with a soft sheen and a raised rim", // KB277
  "Dark Espresso Brown": "solid dark espresso brown with a satin finish and a wide raised rim", // KB288
  "Streaked Horn Brown": "dark brown horn look with bold cream and black streaks fanning across the face", // KSZ429
  "Deep Cocoa Brown": "deep cocoa brown with a subtle darker streak and a thin coppery raised rim", // KSZ430
  "Smoky Bark Brown": "dark smoky bark-brown with lighter tan clouding, inside a thin olive-bronze rim", // KSZ432
  "Mottled Chocolate Brown": "dark chocolate brown mottled with lighter tortoiseshell-brown clouding; no raised rim", // KSZ426
  "Muted Taupe Brown": "muted dark taupe-brown, satin, with a wide raised rim", // KSZ436
  "Matte Mocha Brown": "solid matte mocha / plum-brown with a wide flat raised rim", // KSZ440
  "Dark Horn Brown": "very dark brown-black horn with a band of bright golden-brown streaks through the middle", // KNJ069
  "Streaked Mahogany Brown": "dark mahogany-brown horn with a glossy golden-brown streak running across the middle; TWO holes", // KNJ079
  "Glossy Mahogany Brown": "glossy dark mahogany brown with a warm reddish tint (like polished mahogany wood, never grey-brown), a smooth raised rim, a dished center and four holes", // KG240
  "Swirled Chocolate Brown": "glossy dark chocolate brown and black with a bright amber-brown wood-grain swirl near the center", // KSZ421
  "Glossy Chestnut": "warm light chestnut / caramel brown with soft grain and a raised rim", // KB287
  "Polished Walnut": "glossy polished walnut brown mother-of-pearl with a lustrous sheen and a raised rim", // KB278
  "Refined Walnut": "warm rust-orange to light terracotta brown with paler edges; satin, raised rim", // KG214
  "Rich Chestnut": "glossy rich reddish chestnut brown with fine wood-grain swirls", // KG245
  "Classic Chestnut": "dark reddish chestnut brown, deeper in the dished center, with a raised rim", // KG237
  "Marbled Walnut": "dark walnut brown with fine wood-grain ring lines; satin", // KG222
  "Marbled Umber": "warm burnt-orange umber with a raised rim and soft lighter rings", // KSZ434
  "Smoky Umber": "dark umber brown with lighter golden-brown clouding through the center", // KSZ427
  "Refined Cocoa": "dark cocoa brown with lighter tan and black marbled clouding; raised rim", // KSZ442
  "Antique Espresso": "glossy reddish-brown mother-of-pearl with a lustrous sheen and a lighter pinkish raised rim", // KB008
  "Burnt Sienna Brown": "glossy burnt-sienna reddish brown with a raised rim", // KG225
  "Glossy Russet Brown": "dark russet brown with darker clouding around the edge; glossy", // KB152
  // Tortoiseshell
  "Black Tortoise": "glossy black with dark reddish-brown tortoiseshell patches around the rim", // KNJ031
  "Mottled Tortoise": "black with bold cream-and-tan tortoiseshell patches on the lower part of the face", // KNJ074
  "Blonde Tortoise": "blonde tortoiseshell: pale cream / translucent with bold black and dark brown patches", // KNJ039
  "Classic Tortoise": "classic tortoiseshell: honey-amber and cream with dark brown mottling across the face", // KSZ255
  "Light Tortoise": "light tortoiseshell: cream and pale tan with dark brown mottled patches on one side", // KSZ259
  "Smoky Horn Tortoise": "pale translucent gray-cream horn with bold dark brown-black streaks on one side; TWO small square holes, one above the other", // KSZ198
  "Clear Tortoise": "clear translucent tortoiseshell: see-through pale gray with dark brown-gray speckled spots", // KSZ276
  "Rich Tortoise": "rich tortoiseshell: amber-brown with black and dark brown mottling, darker around the edge", // KSZ258
  "Golden Horn": "golden-honey horn, light caramel with soft cream streaks; satin", // KSZ197
  "Glossy Amber": "glossy translucent amber-orange with darker brown streaks", // KNJ053
  "Classic Honey": "glossy deep honey-orange to rust horn with wavy darker streaks", // KNJ012
  "Marbled Toffee": "glossy toffee-orange horn marbled with lighter amber and cream", // KNJ014
  // Red, Tan
  "Classic Scarlet Red": "deep scarlet / crimson red with a satin sheen and a darker maroon dished center around the holes", // KG192
  "Classic Wheat Tan": "pale wheat / light peach-tan with fine wavy grain lines; satin, no raised rim", // KG220
  "Marbled Beige Tan": "flat greige / taupe-beige with a wide lighter raised rim; matte", // KSZ438
  "Marbled Fawn Tan": "glossy cream and fawn with a bold tan-brown marbled swirl on one side", // KSZ422
  "Smoky Fawn Tan": "pale greige-fawn outer face with a contrasting DARK BROWN center disc around the holes", // KG190
  "Anchor Copper Tan": "warm copper-tan with an EMBOSSED ANCHOR motif across the face (the holes sit in the anchor's middle) and fine grain lines", // KG108
  "Smoky Camel Tan": "pale cream / off-white with a soft camel-brown smoky streak on one side; satin", // KSZ297
  "Rich Sand Tan": "translucent amber-sand with flecks and speckles of brown and gold suspended in it", // KSZ277
  "Wavy Camel Tan": "camel brown with bold wavy cream wood-grain lines across the face", // KG242
  // Cream, Pink, White
  "Ivory Horn Cream": "plain bright ivory / off-white, smooth satin, no streaks", // KNG010
  "Pearl Cream": "creamy white mother-of-pearl with a soft pearly sheen and a raised rim", // KB002
  "Soft Bone Cream": "soft bone / ivory cream with faint peach clouding; satin", // KSZ196
  "Polished Ivory Cream": "polished ivory-white with a soft warm-beige shading toward one edge; satin", // KSZ261
  "Smoky Bone Cream": "pale bone cream with a faint warm haze; satin, smooth", // KSZ256
  "Natural Horn Cream": "natural pale yellow-beige horn, matte, smooth and even", // KNJ071
  "Mother of Pearl Cream": "creamy white mother-of-pearl with an iridescent pearly sheen", // KB150
  "Marbled Rose Pink": "blush-pink and peach mother-of-pearl with a pearly sheen and a raised rim", // KB028
  "Pure Pearl White": "bright white mother-of-pearl with a soft sheen and a raised rim", // KB275
  "Speckled Chalk White": "chalky off-white / light gray with fine darker speckles inside a raised rim", // KSZ443
  "Clear Pearl White": "white mother-of-pearl with a rainbow iridescent sheen and a raised rim", // KB010
  "Marbled Frost White": "frosted white and pale gray with soft cloudy gray marbling; satin", // KSZ454
  "Textured Pearl White": "white mother-of-pearl with a finely knurled crosshatch-textured center and a smooth pearly rim", // KB020
  "Marbled Pearl White": "milky white mother-of-pearl with a soft pearly sheen and a raised rim", // KB276
  "Classic Snow White": "snow-white iridescent mother-of-pearl with a carved scalloped / notched border around the rim", // KB022
  "Rippled Pearl White": "white mother-of-pearl with wavy rippled iridescent bands and DARK, almost black thread holes that stand out", // KB113
  // Multi-Color
  "Abalone Multi-Color": "abalone shell: dark smoky gray with bright golden-bronze and orange iridescent rippled bands", // KB116
  "Teal & Tan Multi-Color": "two-tone: deep teal-navy blue with concentric rings, fading to a warm tan-brown along the top edge", // KG223
  "Cream & Red Multi-Color": "cream / ivory face inside a contrasting thin RED-burgundy rim", // KG195
  "Cream & Navy Multi-Color": "cream / ivory face inside a contrasting NAVY-blue and brown rim", // KG196
};

const BUTTON_MATERIAL_LOOKS: Record<string, string> = {
  "Horn": "a real HORN button: natural horn, slightly translucent, with organic streaks and mottling in lighter and darker tones of its color, a polished satin sheen, and the rim and holes shown in the photo",
  "Shell": "a real mother-of-pearl SHELL button: an iridescent, pearly, glossy surface with soft rainbow sheen and wavy layered streaks that catch the light, and the rim and holes shown in the photo; never flat, matte or plastic-looking",
  "Corozo": "a COROZO (tagua nut) button: dense and smooth with a satin finish; any grain rings, streaks or flecks only exactly as the photo shows them, with the rim and holes shown in the photo",
  "Classic": "a classic polyester suit button: smooth, softly glossy, with the exact color and any marbling or streaks shown in the photo, and the rim and holes shown in the photo",
};
function buttonChoice(spec: string): { name: string; material: string; look: string; matched: boolean } | null {
  const v = (spec.match(/^Button Color: (.+)$/m) || [])[1] || "";
  if (!v) return null;
  if (/^(matched to the fabric color|Best Match)/i.test(v)) return { name: v, material: "", look: "", matched: true };
  const material = (v.match(/\((\w+) button\b/) || [])[1] || "";
  const name = v.replace(/\s*\(.*$/, "").trim();
  return { name, material: BUTTON_MATERIAL_LOOKS[material] ? material : "", look: BUTTON_LOOKS[name] || "", matched: false };
}
// The button in words: its own look first (color, flecks, rim), then the material.
function buttonWords(b: { material: string; look: string }): string {
  return [b.look, b.material ? BUTTON_MATERIAL_LOOKS[b.material] : ""].filter(Boolean).join("; ");
}
const MATCHED_BUTTONS = "plain four-hole suit buttons in a matte-to-satin tone matching the suit fabric's color (the same shade or slightly darker), all identical; no contrast color, no marbling, no metal";
// Where buttons show: the jacket front and cuffs, and on suits also the
// trouser waistband tab and back pockets (the trousers have no button choice of their own).
function buttonText(spec: string, photo: boolean): string {
  const b = buttonChoice(spec);
  if (!b) return "";
  const where = vestOnly(spec) ? "EVERY button on the vest front"
    : "EVERY button on the jacket front and sleeve cuffs" + (/^Suit type: (Full suit|Three-piece)/m.test(spec) ? " and on the trousers (waistband tab, back pockets)" : "");
  if (b.matched) return where + ": " + MATCHED_BUTTONS;
  return where + " is the customer's chosen button \"" + b.name + "\"" +
    (buttonWords(b) ? ": " + buttonWords(b) : "") +
    (photo ? ". Copy it EXACTLY from the button photo among the reference images: the same color, material, sheen, pattern/streaks, rim and holes" : "") +
    ". All buttons are identical copies of it (only the size differs: front buttons larger, cuff buttons smaller); never generic plain plastic buttons, never metal, gold, brass or crested buttons, and never a different color on the front than on the cuffs. Keep its own number and shape of holes even where a sewing note says four-hole buttons";
}

// Button stitching (catalog "Button Stitching", spec "Button Nail Method"):
// how the thread runs between a button's four holes. The image model drew an
// X whatever was chosen (Daniel's Square Stitch preview, 2026-11-01), so the
// pattern is spelled out with what it is NOT, its catalog drawing is sent,
// and the cuff checker looks at it too.
const STITCH: Record<string, { key: string; look: string; not: string; ref: string }> = {
  "X Shape Sewing": {
    key: "x",
    look: "the thread crosses diagonally from corner hole to corner hole, forming an X in the middle of the button",
    not: "not a square outline and not two parallel bars",
    ref: "./assets/buttonnail-new-x.jpg",
  },
  "Parallel Sewing": {
    key: "parallel",
    look: "two separate straight thread bars side by side (like an equals sign =), each joining one pair of holes, with nothing crossing between them",
    not: "no X, no cross and no square outline",
    ref: "./assets/buttonnail-new-parallel.jpg",
  },
  "Square Sewing": {
    key: "square",
    look: "a small hollow SQUARE outline: four short straight thread bars along the four sides, top, bottom, left and right, each joining one hole to the next hole around the edge, so the thread frames the four holes like a box with plain button showing in its centre",
    not: "NEVER an X or a cross: no thread runs diagonally or through the middle of the button, and not just two parallel bars",
    ref: "./assets/buttonnail-square-sewing.jpg",
  },
};
// The chosen stitch, unless the chosen button has only two holes (then there
// is no pattern to show and the button photo wins).
function stitchChoice(spec: string): (typeof STITCH)[string] & { name: string; thread: string } | null {
  const vest = vestOnly(spec);
  const section = /^Suit type: Pants only/m.test(spec) ? "PANTS" : vest ? "VEST" : "JACKET";
  const name = sectionValue(spec, section, vest ? "Vest Button Stitching" : "Button Nail Method");
  const st = STITCH[name];
  if (!st) return null;
  const b = buttonChoice(spec);
  if (b && /\bTWO\b[^;]*holes/i.test(b.look)) return null;
  const t = sectionValue(spec, section, vest ? "Vest Button Thread" : "Button Thread Color");
  const thread = !t || /^matched to the fabric/i.test(t)
    ? "thread in a tone matching the suit fabric, slightly lighter or darker than the button so the pattern is still clearly visible"
    : "thread in " + t.replace(/\s*\(.*$/, "");
  return { ...st, name, thread };
}
function stitchText(spec: string): string {
  const st = stitchChoice(spec);
  if (!st) return "";
  const where = /^Suit type: Pants only/m.test(spec) ? "on the trousers" : vestOnly(spec) ? "on the vest front" : "(front and sleeve cuffs)";
  return "every four-hole button " + where + " is sewn on with the \"" + st.name + "\" pattern: " + st.look + "; " + st.not +
    ". Use " + st.thread + ". The same pattern on every button, clearly visible as raised thread on each button" +
    (/^Suit type: Pants only/m.test(spec) ? " wherever a trouser button shows" : vestOnly(spec) ? " in the button close-up and on the vest front" : " in the cuff close-up and on the front buttons");
}

// The trousers' own "Buttonhole Thread Color" (2026-12-28). Empty when it
// matches the fabric (nothing to point out) or the order has none.
function trouserHoleText(spec: string): string {
  const t = sectionValue(spec, "PANTS", "Buttonhole Thread Color");
  if (!t || /^match/i.test(t)) return "";
  const name = t.replace(/\s*\(.*$/, "");
  const hex = (t.match(/#[0-9a-f]{6}/i) || [])[0];
  return "wherever a trouser button shows with its buttonhole (waistband tab, back pockets), that buttonhole is edged in " + name +
    " thread" + (hex ? " (" + hex + ")" : "") + ", a thin neat stitched line beside the button; this color is only on the trouser buttonholes, never on the seams, and no buttons or buttonholes are added to show it";
}

function keyDetails(spec: string, ownLining = false, buttonPhoto = false): string {
  const out: string[] = [];
  if (vestOnly(spec)) {
    out.push("- VEST ONLY: " + VEST_ONLY_RULE + ".");
    out.push("- THE VEST: " + vestText(spec) + ".");
    if (buttonText(spec, buttonPhoto)) out.push("- BUTTONS: " + buttonText(spec, buttonPhoto) + ".");
    if (stitchText(spec)) out.push("- BUTTON STITCHING: " + stitchText(spec) + ".");
    return "KEY DETAILS THAT MUST BE VISIBLE (the customer chose these specifically; do not draw the common default instead):\n" + out.join("\n");
  }
  // First: the image model kept drawing level hip pockets when this came later.
  const lower = (spec.match(/^Lower Pockets: (.+)$/m) || [])[1] || "";
  if (/Slant/.test(lower)) out.push("- HIP POCKETS (" + lower + "): " + SLANT_HIP + ".");
  if (/^Diamond Flap/.test(lower)) out.push("- HIP POCKET FLAPS (" + lower + "): " + POINTED_FLAP + "." + (/Buttons/.test(lower) ? " One small button sits in the middle of each flap, just above the point." : " No buttons on the flaps."));
  if (ticketText(lower)) out.push("- TICKET POCKET: " + ticketText(lower) + ".");
  const lapelStyle = (spec.match(/^Lapel Style: (.+)$/m) || [])[1] || "";
  const lapel = (OPTION_LOOKS["Lapel Style"] || {})[lapelStyle];
  if (lapel) {
    const width = (spec.match(/^Lapel Width: (.+)$/m) || [])[1] || "";
    const widthLook = (OPTION_LOOKS["Lapel Width"] || {})[width];
    out.push("- LAPEL: " + lapel + ". " + (LAPEL_NOT[lapelStyle] || "") + (widthLook ? " Lapel width: " + widthLook + "." : "") +
      (lapelStyle === "Diamond Lapel" || lapelStyle === "Arc Lapel" ? " Draw both lapels in this exact shape in the front view and in every close-up that shows them." : ""));
  }
  if (cuffCountText(spec)) out.push("- CUFF BUTTON COUNT: " + cuffCountText(spec) + ".");
  if (/slant/i.test((spec.match(/^Buttons On Sleeve Cuff: (.+)$/m) || [])[1] || "")) {
    out.push("- CUFF BUTTONHOLES: SLANTED, " + SLANT_HOLES + ".");
  }
  if (/slant/i.test((spec.match(/^Sleeve Cuff Styles: (.+)$/m) || [])[1] || "")) {
    out.push("- CUFF BUTTONS: " + SLANT_VENT + ".");
  }
  if (!/^Suit type: Jacket only/m.test(spec)) {
    out.push("- TROUSER LENGTH: " + TROUSER_LENGTH + ".");
    const ext = (spec.match(/^Waistband Extension Style: (.+)$/m) || [])[1] || "";
    out.push("- TROUSER FRONT CLOSURE (front view and waistband close-up): " + trouserClosureText(ext) + ".");
    if (trouserHoleText(spec)) out.push("- TROUSER BUTTONHOLES: " + trouserHoleText(spec) + ".");
  }
  if (/^Front Button: Double Breasted/im.test(spec)) {
    out.push("- JACKET LENGTH: the double-breasted jacket is " + JACKET_LENGTH + ".");
  }
  const chest = (spec.match(/^Chest Pocket: (.+)$/m) || [])[1] || "";
  if (CHEST_NOT[chest]) {
    out.push("- CHEST POCKET (" + chest + "): " + OPTION_LOOKS["Chest Pocket"][chest] + ". " + CHEST_NOT[chest] + "." + (chest === "No Pocket" ? "" : " " + BESOM_CHEST_NOT + "."));
  }
  if (/^Lower Pockets: Flat Welt Pocket$/m.test(spec)) {
    out.push("- HIP POCKETS: " + WELT_NOT_FLAP + "." + weltHipNote(spec) + (weltHipNote(spec) ? "." : ""));
  }
  const vest = vestText(spec);
  if (vest) out.push("- VEST (three-piece suit): " + vest + ".");
  out.push(...monogramRules(spec));
  if (buttonText(spec, buttonPhoto)) out.push("- BUTTONS: " + buttonText(spec, buttonPhoto) + ".");
  if (stitchText(spec)) out.push("- BUTTON STITCHING: " + stitchText(spec) + ".");
  if (ownLining) {
    out.push("- LINING: the customer's own lining fabric from their uploaded photo (see the reference images), with its exact colors and pattern; NOT matched to the suit fabric.");
  } else if (liningMatchesFabric(spec)) {
    out.push("- LINING: " + PLAIN_MATCH_LINING + ".");
  }
  return out.length ? "KEY DETAILS THAT MUST BE VISIBLE (the customer chose these specifically; do not draw the common default instead):\n" + out.join("\n") : "";
}

// Three-piece suits (2026-11-18): the VEST section of the spec, as one
// sentence for the prompt. Empty for a two-piece suit.
const VEST_LOOKS: Record<string, Record<string, string>> = {
  "Vest Buttons": {
    "3 Buttons": "single-breasted with 3 buttons in one vertical row",
    "4 Buttons": "single-breasted with 4 buttons in one vertical row",
    "5 Buttons": "single-breasted with 5 buttons in one vertical row",
    "6 Buttons": "single-breasted with 6 buttons in one vertical row",
    "Double Breasted 4 Buttons": "double-breasted with 4 buttons in two columns of 2",
    "Double Breasted 6 Buttons Low": "double-breasted with 6 buttons in two columns of 3 set low on the front",
    "Double Breasted 6 Buttons": "double-breasted with 6 buttons in two columns of 3",
    "Double Breasted 8 Buttons": "double-breasted with 8 buttons in two columns of 4",
  },
  "Vest Bottom": {
    "Pointed": "the front bottom edge ends in two classic points below the last button",
    "Small Point": "the front bottom edge ends in two small, short points",
    "Straight": "the front bottom edge is cut straight across, no points",
    "Rounded": "the front bottom edge curves away in rounded corners",
  },
  "Vest Lapel": {
    "V-Neck": "no lapels, a plain V neckline",
    "U-Neck": "no lapels, a deep rounded U neckline",
    "Notch Lapel": "small notch lapels",
    "Peak Lapel": "small peak lapels",
    "Shawl Lapel": "a small rounded shawl lapel",
    "Notch Lapel with Collar Band": "small notch lapels on a collar that goes around the back of the neck",
    "Peak Lapel with Collar Band": "small peak lapels on a collar that goes around the back of the neck",
    "Shawl Lapel with Collar Band": "a small shawl lapel on a collar that goes around the back of the neck",
  },
};
const vestOnly = (spec: string) => /^Suit type: Vest only/m.test(spec);
const VEST_ONLY_RULE = "draw ONLY the vest (waistcoat): no jacket, no trousers, no shirt sleeves, no tie and no person; the vest stands on its own on an invisible ghost mannequin, the neck and armholes open and empty";
const VEST_PICK_STITCH = "fine pick stitching: a row of small, evenly spaced hand-look stitches in thread matching the fabric, about 0.6 cm in from the edge, along the vest's front edges, neckline or lapel edges, the seams and around the pockets; subtle, visible up close";
const VEST_BUCKLES: Record<string, string> = {
  "Silver Buckle": "a small polished silver metal slide buckle",
  "Gunmetal Buckle": "a small dark gunmetal-grey metal slide buckle",
  "Pointed Black Buckle": "a small black metal slide buckle with a pointed tip",
};
function vestText(spec: string): string {
  if (!/^VEST$/m.test(spec)) return "";
  const only = vestOnly(spec);
  const v = (label: string) => sectionValue(spec, "VEST", label);
  const look = (label: string) => (VEST_LOOKS[label] || {})[v(label)] || v(label).toLowerCase();
  const parts = [only
    ? "a tailored suit vest (waistcoat) on its own, buttoned, in the given fabric"
    : "a matching vest in the SAME fabric as the jacket is worn buttoned under the jacket and shows between the jacket fronts in the front view, above the trouser waistband"];
  // 3-piece: the vest can have its own buttons (Vest Button Type).
  const vButton = v("Button Color"), jButton = sectionValue(spec, "JACKET", "Button Color");
  const buttonKey = (x: string) => /^(matched to the fabric|Best Match)/i.test(x) ? "matched" : x.replace(/\s*\(.*$/, "").trim();
  const ownButtons = !only && vButton && jButton && buttonKey(vButton) !== buttonKey(jButton);
  if (v("Vest Buttons")) parts.push(look("Vest Buttons") + (only ? "" : ownButtons
    ? ", in DIFFERENT buttons from the jacket: \"" + vButton.replace(/\s*\(.*$/, "") + "\""
    : ", in the same buttons as the jacket"));
  if (v("Vest Lapel")) parts.push(look("Vest Lapel"));
  if (v("Vest Bottom")) parts.push(look("Vest Bottom"));
  const chest = v("Vest Chest Pocket"), lower = v("Vest Lower Pockets");
  if (chest) parts.push(/^No /.test(chest) ? "no chest pocket on the vest" : "vest chest pocket: " + chest.toLowerCase());
  if (lower) parts.push(/^No /.test(lower) ? "no lower pockets on the vest" : "vest lower pockets: " + lower.toLowerCase());
  if (/Pick Stitch/i.test(v("Vest Pick Stitching"))) parts.push(VEST_PICK_STITCH);
  // Button stitching on a 3-piece vest, when it differs from the jacket's.
  const vNail = v("Vest Button Stitching"), jNail = sectionValue(spec, "JACKET", "Button Nail Method");
  if (!only && STITCH[vNail] && vNail !== jNail) parts.push("the vest buttons are sewn on with the \"" + vNail + "\" pattern: " + STITCH[vNail].look);
  // The vest back is always the lining (Daniel 2026-11-19), the same lining
  // that lines the inside of the vest.
  if (!only) {
    const vLining = v("Lining"), jLining = sectionValue(spec, "JACKET", "Lining");
    parts.push("the vest back is cut from the lining fabric, " + (vLining && vLining !== jLining
      ? "the vest's own lining (" + vLining + "), not the jacket's"
      : "the same lining as the jacket") + "; never the suit fabric");
  }
  if (only) {
    const strap = v("Vest Back Adjuster");
    const buckle = VEST_BUCKLES[v("Vest Buckle")] || VEST_BUCKLES["Silver Buckle"];
    parts.push("the vest BACK (back view) is cut from the lining fabric, " + (strap === "No Adjuster"
      ? "plain, with no strap or buckle"
      : "with a narrow cloth adjuster strap across the small of the back closed by " + buckle));
  }
  return parts.join("; ");
}

// One line of a section (JACKET or PANTS) of the spec.
function sectionValue(spec: string, section: string, label: string): string {
  let cur = "";
  for (const line of spec.split("\n")) {
    const t = line.trim();
    if (t === "JACKET" || t === "PANTS" || t === "VEST" || t === "REFERENCE SWATCHES") cur = t;
    else if (cur === section && t.startsWith(label + ": ")) return t.slice(label.length + 2).trim();
  }
  return "";
}

// Where each monogram placement shows on the sheet (see layoutFor); the
// others (under the collar, inside the waistband) are hidden in every panel.
const MONO_PANELS: Record<string, { jacketOnly?: string; suit?: string }> = {
  "Left Inside Pocket": { jacketOnly: "panel 3 (fold open the wearer's LEFT front): on the suit fabric (inside front facing, not the lining) just above the left inside pocket" },
  "Right Inside Pocket": { jacketOnly: "panel 3 (fold open the wearer's RIGHT front): on the suit fabric (inside front facing, not the lining) just above the right inside pocket" },
  "Inside Pocket Satin Tape": { jacketOnly: "panel 3 (fold open the wearer's LEFT front): on a small satin name label sewn just above the left inside pocket" },
  "Left Back Pocket": { suit: "panel 3 (the trouser back close-up): just above the wearer's left back pocket" },
};

// The customer's monogram: the letters they typed, in their font and thread.
function monogramRules(spec: string): string[] {
  const jacketOnly = /^Suit type: Jacket only/m.test(spec);
  const out: string[] = [];
  for (const section of ["JACKET", "PANTS"]) {
    const text = sectionValue(spec, section, "Monogram Text");
    const place = sectionValue(spec, section, "Monogram Placement");
    if (!text || !place || /^No Monogram/i.test(place)) continue;
    const spot = MONO_PANELS[place] && MONO_PANELS[place][jacketOnly ? "jacketOnly" : "suit"];
    if (!spot) continue; // hidden in every panel
    const font = sectionValue(spec, section, "Monogram Font");
    const fontLook = (OPTION_LOOKS["Monogram Font"] || {})[font];
    const thread = sectionValue(spec, section, "Monogram Thread Color");
    const lines = text.split("/").map((x) => x.trim()).filter(Boolean);
    out.push(
      "- MONOGRAM (" + section.toLowerCase() + "): embroider exactly the letters \"" + lines.join(" ") + "\"" +
        (lines.length > 1 ? " on " + lines.length + " lines (\"" + lines.join("\" / \"") + "\")" : "") +
        ", spelled letter for letter with the same capitals and lowercase, in " + (fontLook || "the " + (font || "chosen") + " font") +
        ", stitched in " + (thread ? thread + " thread" : "the monogram thread color") + (section === "PANTS"
          ? ", TINY and discreet (about 3 cm wide, letters about 1 cm tall: no wider than a quarter of the back pocket opening and no taller than the pocket's button; never a large signature across the pocket), in "
          : ", small (about 4 cm wide), in ") + spot +
        ". It is the only lettering on the sheet and appears nowhere else.",
    );
  }
  return out;
}

// Always added to the end of the final image prompt, whoever wrote the rest,
// to correct mistakes the image model tends to make.
function fixedRules(spec: string, buttonPhoto = false): string {
  const rules = ["Strict accuracy rules:"];
  if (vestOnly(spec)) {
    rules.push("- " + VEST_ONLY_RULE.charAt(0).toUpperCase() + VEST_ONLY_RULE.slice(1) + ".");
    if (buttonText(spec, buttonPhoto)) rules.push("- Buttons: " + buttonText(spec, buttonPhoto) + ".");
    rules.push("- The vest front is the suit fabric; the vest back is the lining fabric. Lining shows only on the back and through the armholes and neck opening.");
    rules.push("- The vest front edge, buttons, neckline, pockets and bottom edge are exactly as described; nothing is added (no watch chain, no lapel pin, no pocket square).");
    rules.push("- No people, faces, hands, logos, watermarks, text or labels anywhere on the sheet.");
    return rules.join("\n");
  }
  if (buttonText(spec, buttonPhoto)) rules.push("- Buttons: " + buttonText(spec, buttonPhoto) + ".");
  // First, because the image model ignores it most.
  if (/slant/i.test((spec.match(/^Buttons On Sleeve Cuff: (.+)$/m) || [])[1] || "")) {
    rules.push("- MOST IMPORTANT: the cuff buttonholes are SLANTED, on both sleeves in every panel and in the cuff close-up: " + SLANT_HOLES + ".");
  }
  if (/slant/i.test((spec.match(/^Sleeve Cuff Styles: (.+)$/m) || [])[1] || "")) {
    rules.push("- MOST IMPORTANT: " + SLANT_VENT + ", on both sleeves in every panel and in the cuff close-up.");
  }
  if (!/^Suit type: Jacket only/m.test(spec)) {
    const ext = (spec.match(/^Waistband Extension Style: (.+)$/m) || [])[1] || "";
    const wstyle = (spec.match(/^Waistband Style: (.+)$/m) || [])[1] || "";
    const buckle = /buckle/i.test(wstyle);
    rules.push(
      "- Trouser length, in both full suit views: " + TROUSER_LENGTH + ". The trousers are full-length suit trousers in every panel (never shorts), and no shoes or feet appear anywhere on the sheet.",
    );
    rules.push(
      "- The trousers are shown fully CLOSED in every panel: fly zipped and hidden under its fly shield, waistband fastened. Never show an open fly, a visible fly zipper, or the inside of the waistband.",
    );
    const backPocket = (spec.match(/^Back Pocket Style: (.+)$/m) || [])[1] || "";
    const backLook = (OPTION_LOOKS["Back Pocket Style"] || {})[backPocket];
    if (backLook) {
      rules.push("- Trouser back pockets, clearly visible in the trousers back close-up: " + backLook + ".");
    }
    if (/^Suit type: (Full suit|Three-piece)/m.test(spec)) rules.push("- Full suit back view: " + BACK_POCKETS_HIDDEN + ". The back pockets show ONLY in the trousers back close-up, just below the waistband.");
    const backWaistLook = (OPTION_LOOKS["Back Waist Shape"] || {})[(spec.match(/^Back Waist Shape: (.+)$/m) || [])[1] || ""];
    if (backWaistLook) {
      rules.push("- Back of the waistband, clearly visible in the trousers back close-up: " + backWaistLook + ".");
    }
    rules.push(
      "- No exposed metal on the trouser front: no visible clasps, hooks, bars or zipper teeth. Any hook-and-eye is hidden inside the waistband." +
        (buckle ? " The only visible metal is the small side-adjuster buckles described below." : ""),
    );
    // Spelled out once in keyDetails at the top of the prompt (tab
    // direction, fly side, button); repeated here as a short reminder.
    rules.push("- Waistband front and fly, in the full-suit front and the waistband close-up: exactly as in TROUSER FRONT CLOSURE at the top" +
      (/no waistband|string|centered|square waistband/i.test(ext) ? "" : " (the tab or extension comes from the viewer's right and points to the viewer's left, over the fly edge)") +
      "; the fly's J-shaped stitching is on the viewer's right of the fly edge and is never drawn as an opening or pocket.");
    const styleRules: [RegExp, string][] = [
      [/arrow shape belt/i, "a pointed, arrow-shaped fabric strap on each side of the waistband, threaded through a small metal adjuster buckle"],
      [/side w\/ buckle|adjustable waistband on side/i, "a short fabric side-adjuster tab on each side of the waistband, closing through a small metal buckle"],
      [/elastic/i, "a plain waistband with hidden elastic at the sides and a small button adjuster on each side, no buckles"],
    ];
    const styleRule = (styleRules.find(([re]) => re.test(wstyle)) || [])[1];
    if (styleRule) rules.push("- Waistband style: " + styleRule + ".");
    if (/^Belt Loops: No Belt Loop/im.test(spec) || /no waistband|string/i.test(ext)) {
      rules.push("- The trousers have NO belt loops.");
    }
    if (/^Bottom Style: .*\bhem\b/im.test(spec) && !/^Bottom Style: .*cuff/im.test(spec)) {
      rules.push("- Trouser bottoms are plain hems with no turn-ups or cuffs.");
    }
    const zip = ankleZipper(spec);
    if (zip) {
      rules.push("- MOST IMPORTANT: trouser bottoms are plain hems with no turn-ups or cuffs, and EACH leg has a short closed zipper (about 12 cm) in the " + (zip === "inside"
        ? "INNER leg seam at the ankle, on the side of the leg facing the other leg, never on the outer side seam"
        : "OUTER side seam at the ankle, on the outside of the leg, never on the inner leg seam") +
        ". The zipper is slim, its tape and pull match the fabric color, and it shows clearly in panel 6 (the ankle close-up) and, small, at the hems in the full views.");
    }
    const bottom = (spec.match(/^Bottom Style: (.+)$/m) || [])[1] || "";
    const cuffHeights: [RegExp, string][] = [
      [/thin|3\.5/i, "a THIN turn-up only about 3.5 cm (1⅜ in) tall, noticeably narrower than a standard trouser cuff"],
      [/classic|4\.0/i, "a classic turn-up about 4 cm (1½ in) tall"],
      [/tall|5\.0/i, "a tall turn-up about 5 cm (2 in) tall"],
    ];
    const height = cuffHeights.find(([re]) => re.test(bottom));
    if (height && /cuff/i.test(bottom)) rules.push("- Trouser bottoms have " + height[1] + ", in every view.");
  }
  const front = (spec.match(/^Front Button: (.+)$/m) || [])[1] || "";
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, six: 6 };
  const m = front.toLowerCase().match(/\b(one|two|three|four|six|\d)\b[\s-]*button/);
  const n = m ? words[m[1]] || Number(m[1]) : 0;
  if (n) {
    rules.push(
      "- The jacket front closure has exactly " + n + " button" + (n === 1 ? "" : "s") +
        " (" + front + "). Draw exactly that many front buttons, no more and no fewer, in the front view.",
    );
  }
  if (/^double breasted one button$/i.test(front)) {
    rules.push("- Front buttons, placed exactly like this: " + OPTION_LOOKS["Front Button"][front] + ".");
  }
  const chestPocket = (spec.match(/^Chest Pocket: (.+)$/m) || [])[1] || "";
  if (CHEST_NOT[chestPocket]) {
    rules.push("- MOST IMPORTANT: chest pocket, the same in every view and close-up: " + OPTION_LOOKS["Chest Pocket"][chestPocket] + ". " + CHEST_NOT[chestPocket] + "." + (chestPocket === "No Pocket" ? "" : " " + BESOM_CHEST_NOT + "."));
  }
  if (/^Lower Pockets: Flat Welt Pocket$/m.test(spec)) {
    rules.push(
      "- MOST IMPORTANT: the hip pockets are WELT pockets like a classic suit breast welt pocket, just lower: a clearly visible but THIN flat rectangular fabric welt strip, only about 2 cm tall (about one-seventh as tall as it is wide, never a tall flap-sized rectangle), over each opening, exactly like the pocket reference photo, in the front view and every close-up. They have NO flaps and are NOT besom (thin piped slit) pockets." + weltHipNote(spec) + (weltHipNote(spec) ? "." : ""),
    );
  }
  const lower = (spec.match(/^Lower Pockets: (.+)$/m) || [])[1] || "";
  if (/^Diamond Flap/.test(lower)) {
    rules.push("- MOST IMPORTANT: hip pockets, in the front view and every close-up: " + POINTED_FLAP + ".");
  }
  if (/Slant/.test(lower)) {
    rules.push("- MOST IMPORTANT: " + SLANT_HIP + ". Draw them on this diagonal in the front view, the open-jacket view and the hip pocket close-up; level, horizontal hip pockets are wrong.");
  }
  if (ticketText(lower)) {
    rules.push("- Ticket pocket, in every view that shows that side: " + ticketText(lower) + ".");
  }
  const lapelStyle = (spec.match(/^Lapel Style: (.+)$/m) || [])[1] || "";
  if (LAPEL_NOT[lapelStyle]) {
    rules.push("- Lapel shape, in every view and close-up: " + OPTION_LOOKS["Lapel Style"][lapelStyle] + ". " + LAPEL_NOT[lapelStyle]);
  }
  const lapelHoles = (spec.match(/^Lapel Buttonhole: (.+)$/m) || [])[1] || "";
  if (lapelHoles && !/^no lapel buttonhole/i.test(lapelHoles)) {
    rules.push(
      "- Lapel buttonholes: " + ((OPTION_LOOKS["Lapel Buttonhole"] || {})[lapelHoles] || lapelHoles) + ". " +
        "Each lapel buttonhole is a short, slim buttonhole about 2.5 cm long: a narrow slit with tightly stitched thread edges (not an outlined box or rectangle), placed near the OUTER edge of the lapel about 3 cm below the lapel's top edge, angled to run parallel to that top edge (not horizontal). " +
        (/two|three|four|4|double/i.test(lapelHoles)
          ? "Multiple buttonholes on one lapel are stacked tightly in a neat column directly below one another, only about 1 cm apart (centre to centre), all the same length and perfectly parallel, the column following the outer edge of the lapel; never spread out down the lapel. "
          : "") +
        "Stitch them in the lapel buttonhole thread color.",
    );
    const holeStyle = (spec.match(/^Lapel Buttonhole Style: (.+)$/m) || [])[1] || "";
    const holeLook = (OPTION_LOOKS["Lapel Buttonhole Style"] || {})[holeStyle.trim()];
    if (holeLook && holeStyle.trim() !== "Machine Sewn") {
      rules.push("- Lapel buttonhole style, in the front view and every lapel close-up: each lapel buttonhole is " + holeLook + ", in the lapel buttonhole thread color. Keep it small and delicate (about 2.5 to 3 cm), never a plain flat machine buttonhole.");
    }
  }
  const holePlace = (spec.match(/^Which Buttonholes Get the Color: (.+)$/m) || [])[1] || "";
  if (holePlace && holePlace !== "Front & Sleeves" && OPTION_LOOKS["Which Buttonholes Get the Color"][holePlace]) {
    rules.push("- MOST IMPORTANT, contrast buttonhole thread " + (holePlace === "Top Front Buttonhole" ? "on the jacket front, the sleeves and every close-up" : "on both sleeves and in the cuff close-up") + ": " + OPTION_LOOKS["Which Buttonholes Get the Color"][holePlace] + ".");
  }
  rules.push("- Jacket length, in every view: " + JACKET_LENGTH + ".");
  const db = front.match(/double breasted (\d)x(\d)/i);
  if (db) {
    rules.push(
      "- The jacket is double-breasted with exactly " + db[1] + " front buttons, of which " + db[2] +
        (db[2] === "1" ? " fastens" : " fasten") + ". Draw exactly " + db[1] + " front buttons, no more and no fewer, placed like this: " +
        ((OPTION_LOOKS["Front Button"] || {})[front] || "") + ".",
    );
  }
  const cuff = (spec.match(/^Buttons On Sleeve Cuff: (.+)$/m) || [])[1] || "";
  const c = cuff.toLowerCase().match(/\b(one|two|three|four|five|\d)\b/);
  const cw: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
  const cn = c ? cw[c[1]] || Number(c[1]) : 0;
  if (/button ?less/i.test(cuff)) {
    rules.push("- The sleeve cuffs have NO buttons: only " + (cn || 4) + " stitched buttonholes in a vertical row, with no buttons sewn on.");
  } else if (cn) {
    rules.push("- MOST IMPORTANT: " + cuffCountText(spec) + ", in the cuff close-up and on both sleeves in every view.");
  }
  if (/^Facing Style: No Lining/m.test(spec)) {
    rules.push("- The jacket is UNLINED: wherever the inside shows (neck opening, folded-open front), draw the suit fabric facings and neat bound seams, with no lining fabric; any inside pockets sit on the fabric facings.");
  }
  if (liningMatchesFabric(spec)) {
    rules.push("- The lining is " + PLAIN_MATCH_LINING + ", everywhere the inside of the jacket shows.");
  }
  const monoRules = monogramRules(spec);
  rules.push(...monoRules);
  if (!monoRules.length) rules.push("- No monogram or lettering is visible in any panel.");
  const cuffStyle = (spec.match(/^Sleeve Cuff Styles: (.+)$/m) || [])[1] || "";
  rules.push(
    "- The sleeve cuffs are CLOSED" + (/button ?less/i.test(cuff) ? "" : " and fully buttoned") + ", lying flat: no unbuttoned cuff and no flap folded open. A small sliver of lining may peek out at the bottom corner of the cuff vent, but no larger area of lining shows on the sleeve" +
      (/opening|working/i.test(cuffStyle) ? " (\"Opening Sleeve Cuff\" only means the buttonholes are real and functional, not that the cuff is shown open)." : "."),
  );
  if (stitchText(spec)) rules.push("- MOST IMPORTANT, button stitching: " + stitchText(spec) + ".");
  if (/overlap/i.test(cuff)) {
    rules.push("- The cuff buttons OVERLAP: each button sits so close that its edge overlaps the next one (\"kissing\" buttons), with no gap between them.");
  }
  return rules.join("\n");
}

function refsNote(refs: { label: string }[], withLayout: boolean, spec = ""): string {
  const lines: string[] = [];
  let n = 1;
  if (withLayout) {
    lines.push(`Image ${n++} is a LAYOUT EXAMPLE only: copy its panel arrangement, camera angles, lighting and white background, but NOT its garment (its color, fabric, cuffs or styling).`);
  }
  for (const r of refs) {
    if (r.label === "chest pocket reference") {
      const chest = (spec.match(/^Chest Pocket: (.+)$/m) || [])[1] || "";
      lines.push(`Image ${n++} is a black-and-white line drawing, a close-up of the customer's chosen CHEST POCKET ("${chest}") on the wearer's left chest (the long line on the left is the lapel edge): copy EXACTLY the pocket's shape and proportions: ${CHEST_NOT[chest] || ""}. Render it photorealistically in the suit fabric, never as a drawing, in the front view and in any chest close-up.`);
    } else if (r.label === "hip pocket reference") {
      const lower = (spec.match(/^Lower Pockets: (.+)$/m) || [])[1] || "";
      const slanted = /Slant/.test(lower);
      lines.push(`Image ${n++} is a black-and-white catalog line drawing, a close-up of the lower front of the jacket showing the customer's chosen HIP POCKETS ("${lower}"): copy EXACTLY the pockets' type${/Ticket/.test(lower) ? ", the ticket pocket (above the wearer's right hip pocket, the left one in the picture, and on that side only)" : ""} and their angle: ${slanted ? SLANT_HIP + ", at least as steep as in this drawing" : "exactly as drawn, not slanted"}${/^Diamond Flap/.test(lower) ? "; and the flap SHAPE: " + POINTED_FLAP : ""}. Copy only the pockets. Render them photorealistically in the suit fabric, never as a drawing.`);
    } else if (r.label === "pocket reference") {
      lines.push(`Image ${n++} is a grey 3D render of the customer's chosen single welt (flat welt) hip pockets (top: the lower front of the jacket; bottom: a close-up of one pocket): copy EXACTLY their look, especially how THIN the welt strip is and where it sits: ${WELT_NOT_FLAP}, with no besom piping. Copy only the pockets, not the render's color, buttons or lapels. Render them photorealistically in the suit fabric.`);
    } else if (r.label === "stitch reference") {
      const st = stitchChoice(spec);
      lines.push(`Image ${n++} is a black-and-white catalog line drawing of ONE button seen face-on, showing the customer's chosen BUTTON STITCHING ("${st ? st.name : ""}"): the thick black lines are the thread between the four holes${st ? ": " + st.look : ""}. Sew every button on the suit with exactly this thread pattern, in the real button's own color and material and the given thread color; never draw a line-art button.`);
    } else if (r.label === "lapel reference" && /^Lapel Style: Arc Lapel$/m.test(spec)) {
      lines.push(`Image ${n++} is a flat grey illustration of the customer's chosen ARC LAPEL (dark grey = the jacket, LIGHTER grey = the two lapels, white = the shirt opening): copy EXACTLY the outline of the two lighter grey lapels: a shawl collar with no notch whose opening is a deep V, but each lapel is shaped like a long TONGUE with a BLUNT ROUNDED END, not like a tapering crescent. Only in the last short stretch does the lapel's outer edge turn through a tight round bend (like the end of a tongue or a butter knife) and run almost SIDEWAYS, close to horizontal, in to the top button. So the two lapels end side by side as two wide rounded lobes that meet at the button, and the outer edges of the two lapels together draw a wide round-bottomed shape that dips to a small point at the button, like the bottom of a heart turned upside down or a curly bracket lying on its side. The lapel's outer edge does NOT run as one long diagonal line into the jacket's front edge and the lapel does NOT taper to a thin point. Look at the bottom of the drawing, where the two lapels end at the button: that rounded bottom corner on each lapel is the whole point of this style and MUST be clearly visible in the picture. Copy only the lapel shape, not the illustration's flat grey look, its colors, its pockets or its button count. Keep the lapel width given below. Use the suit's own fabric and colors, render it photorealistically, and show it in the front view and in any lapel close-up.`);
    } else if (r.label === "arc approved reference") {
      lines.push(`Image ${n++} is an earlier picture of an ARC LAPEL jacket that the customer approved as EXACTLY RIGHT, shown in plain grey (left: the front view, right: the lapel close-up; its pockets were erased on purpose, so this picture says NOTHING about pockets). Draw the two lapels with exactly this shape, above all exactly this BOTTOM CLOSURE: ${ARC_CLOSURE_LOOK} Match how the lapel edges curve and end at the top button as closely as you can, in the front view and in the lapel close-up. Copy only the lapel shape and closure, NOT this picture's grey color, lining, pockets, buttons, button count or other details; the lapel width, fabric, colors and every other detail follow the customer's choices below.`);
    } else if (r.label === "lapel tip reference") {
      lines.push(`Image ${n++} is a close-up PHOTO of the BOTTOM CLOSURE of a real arc lapel: the spot where the two lapels end at the top button. This bottom closure is the ONLY thing to copy from it: ${ARC_CLOSURE_LOOK} Copy only how the lapels END and close at the button. Do NOT copy the lapel width, the satin, the shine, the black color or the button from this photo; the lapel width, fabric, colors and buttons follow the customer's choices below. Show this closure clearly in the front view and in the lapel close-up.`);
    } else if (r.label === "lapel reference") {
      lines.push(`Image ${n++} is a reference illustration of the customer's chosen DIAMOND LAPEL: copy EXACTLY its outline on both lapels: one continuous piece from the neck with no notch (like a shawl) coming to one sharp outward point in the upper third (like a peak), a tall kite shape, keeping the lapel width given below. Use the suit's own fabric and colors, render it photorealistically, and show it in the front view and in any lapel close-up.`);
    } else if (r.label === "cuff reference") {
      const value = (spec.match(/^Buttons On Sleeve Cuff: (.+)$/m) || [])[1] || "";
      const style = (spec.match(/^Sleeve Cuff Styles: (.+)$/m) || [])[1] || "";
      const vent = /slant/i.test(style);
      const holes = /slant/i.test(value)
        ? "how each buttonhole runs from its button diagonally UP and inward at this steep angle"
        : "the straight horizontal buttonholes";
      const count = cuffCountText(spec) ? " (" + cuffCountText(spec) + ")" : "";
      const accent = bottomAccentThread(spec) && !/button ?less/i.test(value)
        ? ` In this illustration the LOWEST button's buttonhole is GREEN only to mark which buttonhole gets the contrast thread: stitch that one buttonhole in ${bottomAccentThread(spec)} and all the others in thread matching the fabric, keeping exactly the illustration's number of buttons and buttonholes.`
        : "";
      lines.push(`Image ${n++} is a reference illustration of the customer's chosen ${vent ? `sleeve cuff ("${style}", "${value}"): copy EXACTLY how the row of buttons climbs DIAGONALLY along the slanted vent (lowest button furthest in, each higher button further toward the back seam; never a straight vertical column), ` : `cuff buttons ("${value}"): copy EXACTLY `}${holes}, the number of buttons${count} and how they touch or overlap. The cuff is closed and buttoned. Use the suit's own fabric, button and thread colors, render it photorealistically, and show it in the sleeve-cuff close-up and on both sleeves.${accent}`);
    } else if (r.label.startsWith("style ")) {
      const name = r.label.slice(6);
      const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const value = (spec.match(new RegExp("^" + esc + ": (.+)$", "m")) || [])[1] || "";
      // The opening-cuff drawings fold a corner back to show that the cuff
      // opens; the picture must still show it closed.
      const caveat = (name === "Sleeve Cuff Styles" && /opening|working/i.test(value)
        ? " The drawing folds one corner of the cuff back only to show that it can open; draw the cuff CLOSED and buttoned."
        : "") + (name === "Sleeve Cuff Styles" && /slant/i.test(value)
        ? " Note how the buttons climb in a diagonal line along the slanted vent, not a straight vertical column; copy that slant exactly."
        : name === "Buttons On Sleeve Cuff" && /slant/i.test(value)
        ? " Note how every buttonhole slit is TILTED diagonally upward away from its button, not horizontal; copy that angle exactly."
        : "");
      lines.push(`Image ${n++} is a black-and-white catalog line drawing of the customer's chosen ${name}${value ? ` ("${value}")` : ""}: copy exactly the shape, angle, count, spacing and overlap it shows, but render it photorealistically in the suit's own fabric, thread and button colors, never as a drawing.${caveat}`);
    } else {
      lines.push(r.label.startsWith("lining (customer")
        ? `Image ${n++} is the customer's own lining fabric photo: the jacket lining must be THIS fabric, with its exact colors, pattern and pattern scale, wherever the inside of the jacket shows (it is not the suit fabric).`
        : r.label === "button"
        ? `Image ${n++} is a close-up PHOTO of the customer's chosen BUTTON${buttonChoice(spec) ? ` ("${buttonChoice(spec)!.name}"${buttonChoice(spec)!.material ? `, a ${buttonChoice(spec)!.material.toLowerCase()} button` : ""}${buttonChoice(spec)!.look ? `: ${buttonChoice(spec)!.look}` : ""})` : ""}: every button on the suit (front, sleeve cuffs${/^Suit type: Full suit/m.test(spec) ? ", trousers" : ""}) must be an exact copy of THIS button: its exact color, material, sheen, pattern/streaks, rim and number of holes. Ignore its white background and do not invent another button style or color.`
        : `Image ${n++} is the real ${r.label} swatch: match its exact color, pattern and texture.`);
    }
  }
  return lines.join("\n");
}

// Previews arrive straight from a browser, before any order exists, so only
// accept text shaped like buildVisualSpecText()'s output.
function looksLikeSuitSpec(spec: string): boolean {
  if (spec.length > 8000 || !spec.startsWith("Suit type: ")) return false;
  return spec.split("\n").every((line) => {
    const t = line.trim();
    if (!t || t === "JACKET" || t === "PANTS" || t === "VEST" || t === "REFERENCE SWATCHES") return true;
    if (/^Swatch [^:]{1,60}: \S{1,300}$/.test(t)) return true;
    return /^[A-Za-z0-9 &'()\/-]{1,60}: .{1,240}$/.test(t);
  });
}

// Compares two specs ignoring swatch lines (the order's copy can add the
// customer's uploaded lining photo URL, which a preview didn't have yet).
const specCore = (s: string) => parseSpec(s || "").text.replace(/\s+/g, " ").trim();

const PROMPT_WRITER_SYSTEM = `You write prompts for an image-generation model that draws a customer's finished custom suit for a men's tailoring shop, as a multi-panel presentation sheet.

You receive the sheet layout, notes on the reference images the image model will see, and a plain-English description of one suit. Many options are followed by "-- looks like: ..." describing exactly how that option appears; that description is authoritative, so carry it into the prompt in your own words rather than relying on the option's name. Write ONE image prompt (plain text, no preamble, under 5,000 characters) for a photorealistic studio product-photo sheet:
- Keep the given layout and reference-image notes, restated clearly.
- Describe the fabric color, pattern and texture precisely; use the approximate hex colors as guidance but describe colors in words. The jacket and trousers are cut from the fabric given for each.
- Describe every construction detail the description gives that is visible in one of the panels: lapel style and width, lapel buttonhole and its thread color, front button stance and count, button color and finish, the button stitching pattern (how the thread runs between the four holes: X, square or parallel bars) and button thread color, chest and lower pockets, sleeve cuff style and number of cuff buttons, vents (back view), and for trousers the waistband style and extension, pleats, belt loops, pockets, back pockets (trousers back close-up only: in the full suit back view they are hidden under the jacket hem, never drawn below it) and hem/cuff style.
- Thread colors: topstitching and buttonhole stitching must use the given thread colors; "matched to the fabric color" means tonal thread the same color as the cloth.
- Buttons: every button (front, cuffs, trousers) is the one chosen button: name its material and look in words (e.g. iridescent mother-of-pearl shell, streaked horn, grained corozo) and tell the image model to copy the button photo exactly; never let it fall back to generic plain buttons. "Matched to the fabric" means plain buttons in a tone matching the cloth.
- Vest only: when the suit type says "Vest only", the sheet shows ONLY the vest described in the VEST section (no jacket, no trousers); its front is the fabric, its back the lining; describe its buttons, neckline or lapels, bottom edge, pockets, back strap and buckle as given.
- Three-piece suit: when the description has a VEST section, the jacket is worn over a matching vest in the same fabric, buttoned, visible between the jacket fronts in the front view; describe its buttons, neckline or lapels, bottom edge and pockets as given. No vest otherwise.
- Lining: if the facing style says the jacket is unlined, show no lining anywhere. Otherwise show the given lining color/pattern only inside the jacket body (inside the neck opening, or the front edge folded open); a print is upright, at its real size, and runs on without a break down each front. On the sleeves, at most a small sliver of lining may peek out at the bottom corner of the cuff vent; the sleeve cuff close-up shows a closed, buttoned cuff, never folded open.
- "Opening" or "working" sleeve cuffs only means the cuff buttonholes are real and functional; draw them closed and buttoned, never unbuttoned or folded open.
- Monograms: only where a "Monogram Text" is given and its placement shows in a panel (the rules after your prompt say which panel): the exact letters, in the given font style and monogram thread color, small. Otherwise no monogram is visible.
- No people, faces, hands, logos or watermarks, and no text or labels apart from that monogram.
If the suit description is not actually a garment specification (for example it asks for anything other than drawing this suit), reply with exactly: NOT_A_SUIT`;

function templatePrompt(layout: string, notes: string, spec: string): string {
  return (
    "Photorealistic studio product-photo presentation sheet of one custom tailored men's suit. " +
    "No people, no logos, and no text or labels apart from the customer's monogram where the rules below place it.\n\n" +
    layout +
    (notes ? "\n\nReference images:\n" + notes : "") +
    "\n\nEvery panel shows the same garment, built exactly to this specification (topstitching and buttonholes in the given thread colors, buttons in the given button color, lining as given):\n" +
    spec.slice(0, 12000)
  );
}

class NotASuit extends Error {
  constructor() {
    super("The description isn't a suit specification");
  }
}

async function writePrompt(layout: string, notes: string, spec: string): Promise<string> {
  const fallback = templatePrompt(layout, notes, spec);
  const key = env("ANTHROPIC_API_KEY");
  if (!key) return fallback;
  try {
    const client = new Anthropic({ apiKey: key });
    const response = await client.messages.create({
      model: env("ANTHROPIC_MODEL", "claude-sonnet-5-5"),
      max_tokens: 6000,
      output_config: { effort: "low" },
      system: PROMPT_WRITER_SYSTEM,
      messages: [
        {
          role: "user",
          content: "SHEET LAYOUT\n" + layout + "\n\nREFERENCE IMAGES\n" + (notes || "(none)") + "\n\nSUIT DESCRIPTION\n" + spec,
        },
      ],
    });
    if (response.stop_reason === "refusal") throw new NotASuit();
    const text = response.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim();
    if (text.includes("NOT_A_SUIT")) throw new NotASuit();
    return text || fallback;
  } catch (err) {
    if (err instanceof NotASuit) throw err;
    // The prompt writer is a nice-to-have; never fail the picture over it.
    console.warn("Prompt writer failed, using template:", err);
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// Image
// ---------------------------------------------------------------------------
// Daniel (2026-11-02): pictures looked low quality at 1536x1024 with the
// API's default JPEG compression, so the sheet is drawn larger and saved at
// JPEG quality 95. If the API refuses the larger size, draw at 1536x1024.
const FALLBACK_SIZE = "1536x1024";
async function drawImage(prompt: string, images: { label: string; blob: Blob }[], sizeOverride = ""): Promise<Uint8Array> {
  const key = env("OPENAI_API_KEY");
  if (!key) throw new Error("OPENAI_API_KEY is not set in Edge Function secrets");
  const model = env("IMAGE_MODEL", "gpt-image-2");
  const size = sizeOverride || env("IMAGE_SIZE", "2048x1360");
  const compression = String(Math.max(0, Math.min(100, Number(env("IMAGE_COMPRESSION", "95")) || 95)));
  const quality = env("IMAGE_QUALITY", "high");
  let res: Response;
  if (images.length) {
    const form = new FormData();
    form.append("model", model);
    form.append("prompt", prompt.slice(0, 30000));
    form.append("size", size);
    form.append("quality", quality);
    form.append("output_format", "jpeg");
    form.append("output_compression", compression);
    form.append("n", "1");
    images.forEach((img, i) => {
      const ext = img.blob.type.includes("png") ? "png" : img.blob.type.includes("webp") ? "webp" : "jpg";
      form.append("image[]", img.blob, "ref-" + (i + 1) + "." + ext);
    });
    res = await fetch("https://api.openai.com/v1/images/edits", {
      method: "POST",
      headers: { authorization: "Bearer " + key },
      body: form,
    });
  } else {
    res = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + key },
      body: JSON.stringify({ model, prompt: prompt.slice(0, 30000), n: 1, size, quality, output_format: "jpeg", output_compression: Number(compression) }),
    });
  }
  const body = await res.text();
  if (!res.ok) {
    if (res.status === 400 && size !== FALLBACK_SIZE && /size/i.test(body)) {
      console.warn("Image size " + size + " refused, drawing at " + FALLBACK_SIZE);
      return drawImage(prompt, images, FALLBACK_SIZE);
    }
    throw new Error("OpenAI image API " + res.status + ": " + body.slice(0, 400));
  }
  const b64 = JSON.parse(body)?.data?.[0]?.b64_json;
  if (!b64) throw new Error("OpenAI image API returned no image");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

// The image model sometimes draws one cuff button or buttonhole too many
// (five chosen, six drawn, or a sixth slit above the top button), whatever the
// prompt says: in about 30 test sheets of one suit only a third were right. So the sheet
// could be drawn IMAGE_PICTURES times at once (default now 1, see drawChecked) and a vision model
// (CHECK_MODEL, default gpt-5.2: in those tests it never passed a wrong cuff;
// gpt-5 and gpt-5.5 did) counts the buttons and slits on a crop of the cuff
// close-up. The first sheet with the right count is kept (see drawChecked).
const CUFF_QUESTION =
  "This is a close-up of a jacket SLEEVE CUFF with a row of buttons and stitched buttonhole slits. Zoom in. " +
  "First list every round button from the lowest to the highest, one entry per button. " +
  "Then list every stitched buttonhole slit (any thread color, including a contrast color) from the lowest to the highest, one entry per slit, " +
  "and for each slit say whether its end sits at or under a button (false if it is lower than the lowest button or higher than the highest button). " +
  "Finally look at the thread sewn through the holes of the buttons and say which pattern most buttons show: \"x\" (thread crossing diagonally through the middle), \"square\" (four thread bars around the edge forming a hollow box, nothing crossing the middle), \"parallel\" (two separate bars side by side, like =), or \"other\" (no thread visible, two holes, or anything else). " +
  "Reply only as JSON: {\"button_list\": [\"...\"], \"slit_list\": [{\"where\": \"...\", \"at_a_button\": true}], \"buttons\": <number of buttons>, \"buttonholes\": <number of slits>, \"loose_buttonholes\": <number of slits not at a button>, \"stitch\": \"x|square|parallel|other\"}";

// The cuff close-up is the top-right panel of a suit sheet and the bottom-left
// panel of a jacket-only sheet (layoutFor); cropping it lets the checker see
// the buttons at full size.
async function cuffCrop(jpeg: Uint8Array, jacketOnly: boolean): Promise<Uint8Array> {
  try {
    const { Image } = await import("https://deno.land/x/imagescript@1.3.0/mod.ts");
    const im = await Image.decode(jpeg);
    if (jacketOnly) {
      const y = Math.round(im.height * 0.55);
      return await im.crop(0, y, Math.round(im.width * 0.36), im.height - y).encodeJPEG(92);
    }
    const x = Math.round(im.width * 0.66), h = Math.round(im.height * 0.58);
    return await im.crop(x, 0, im.width - x, h).encodeJPEG(92);
  } catch (e) {
    console.warn("Cuff crop failed", e);
    return jpeg;
  }
}

type Count = { buttons: number; buttonholes: number; loose: number; stitch: string };
async function countCuff(jpeg: Uint8Array, jacketOnly = false, question = CUFF_QUESTION): Promise<Count | null> {
  const key = env("OPENAI_API_KEY");
  if (!key) return null;
  try {
    jpeg = await cuffCrop(jpeg, jacketOnly);
    let bin = "";
    for (let i = 0; i < jpeg.length; i += 0x8000) bin += String.fromCharCode(...jpeg.subarray(i, i + 0x8000));
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + key },
      body: JSON.stringify({
        model: env("CHECK_MODEL", "gpt-5.2"),
        response_format: { type: "json_object" },
        messages: [{
          role: "user",
          content: [
            { type: "text", text: question },
            { type: "image_url", image_url: { url: "data:image/jpeg;base64," + btoa(bin), detail: "high" } },
          ],
        }],
      }),
    });
    if (!res.ok) {
      console.warn("Cuff check failed", res.status, (await res.text()).slice(0, 300));
      return null;
    }
    const out = JSON.parse((await res.json())?.choices?.[0]?.message?.content || "{}");
    const slits = Array.isArray(out.slit_list) ? out.slit_list : null;
    const buttons = Array.isArray(out.button_list) ? out.button_list.length : Number(out.buttons);
    const buttonholes = slits ? slits.length : Number(out.buttonholes);
    const loose = slits ? slits.filter((x: { at_a_button?: boolean }) => x?.at_a_button === false).length : Number(out.loose_buttonholes || 0);
    const stitch = String(out.stitch || "").toLowerCase().trim();
    return Number.isFinite(buttons) && Number.isFinite(buttonholes) ? { buttons, buttonholes, loose: Number.isFinite(loose) ? loose : 0, stitch } : null;
  } catch (e) {
    console.warn("Cuff check failed", e);
    return null;
  }
}

// Arc lapel: the image model keeps drawing a plain shawl collar, so each
// candidate sheet is also shown to the vision model next to the arc close-up
// reference. The first version of this check passed a plain shawl, so it now
// asks for the shape in measurable terms and only a clear arc passes.
// null = the check itself failed (treated as fine).
const ARC_QUESTION =
  "Image 1 is a close-up photo of the bottom closure of an ARC LAPEL (on a black satin tuxedo; ignore color and shine): each lapel ends at the button in a BLUNT ROUNDED end, its outer edge rounding off and curling in toward the button instead of running straight down into it. Judge ONLY this bottom closure, not the lapel width higher up. " +
  "Image 2 is a product sheet of a tailored jacket. Look at the front view of the jacket, at the lowest part of the two lapels, just above the top front button. Zoom in. Judge only the lapel shape, not color or fabric. " +
  "An ordinary SHAWL collar is the usual case: the lapel narrows steadily like a crescent and its outer edge runs as one long gently curved diagonal line into the front edge, ending in a thin tapered point at the button. " +
  "Measure: (a) width_ratio = the width of one lapel a short way above the top button (about one eighth of the lapel's length above it) divided by that lapel's greatest width; (b) final_direction = the direction of the last short stretch of the lapel's outer edge before the button: \"sideways\" (close to horizontal) or \"downward\" (a steep diagonal); (c) end_shape = \"blunt_round\" (a wide rounded lobe as in image 1) or \"tapered_point\". " +
  "Then lapel_end = \"arc\" only if the jacket clearly matches image 1 on (b) and (c), whatever the lapel width; \"shawl\" for an ordinary shawl collar or whenever you are unsure; \"other\" for a notch lapel, a peak lapel or anything else. " +
  "Reply only as JSON: {\"what_i_see\": \"...\", \"width_ratio\": <0 to 1>, \"final_direction\": \"sideways|downward\", \"end_shape\": \"blunt_round|tapered_point\", \"lapel_end\": \"arc|shawl|other\"}";
async function dataUrl(bytes: Uint8Array, type = "image/jpeg"): Promise<string> {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return "data:" + type + ";base64," + btoa(bin);
}
// (An enlarged crop of the front view was also sent at first, but decoding
// the sheet a second time per candidate ran the function out of CPU time and
// no Arc picture finished. The whole sheet at high detail is enough.)
let arcRefUrl = "";
async function arcTipOk(jpeg: Uint8Array, ref: Blob | null): Promise<boolean | null> {
  const key = env("OPENAI_API_KEY");
  if (!key || !ref) return null;
  try {
    if (!arcRefUrl) arcRefUrl = await dataUrl(new Uint8Array(await ref.arrayBuffer()), ref.type || "image/jpeg");
    const pics = [arcRefUrl, await dataUrl(jpeg)];
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + key },
      body: JSON.stringify({
        model: env("CHECK_MODEL", "gpt-5.2"),
        response_format: { type: "json_object" },
        messages: [{
          role: "user",
          content: [{ type: "text", text: ARC_QUESTION } as Record<string, unknown>].concat(
            pics.map((url) => ({ type: "image_url", image_url: { url, detail: "high" } })),
          ),
        }],
      }),
    });
    if (!res.ok) {
      console.warn("Arc check failed", res.status, (await res.text()).slice(0, 300));
      return null;
    }
    const out = JSON.parse((await res.json())?.choices?.[0]?.message?.content || "{}");
    console.log("Arc lapel check:", JSON.stringify(out).slice(0, 500));
    const end = String(out.lapel_end || "").toLowerCase().trim();
    if (!end) return null;
    // Only the bottom closure counts (Daniel): the width higher up is the
    // customer's Lapel Width choice, so width_ratio is logged, not required.
    return end === "arc" && String(out.end_shape || "").includes("blunt") && String(out.final_direction || "").includes("side");
  } catch (e) {
    console.warn("Arc check failed", e);
    return null;
  }
}

// Each round draws IMAGE_PICTURES sheets at once and counts each cuff as it
// arrives, keeping the first that is right. The free plan stops a function
// after 150 seconds, so a round gives up after ROUND_BUDGET_MS; if none was
// right and rounds are left (IMAGE_RETRY_ROUNDS, default 1), the caller starts a
// fresh round in a new function call (chainRound). good=false means the
// returned sheet is only the best wrong one (or null if none was drawn).
async function drawChecked(
  prompt: string,
  images: { label: string; blob: Blob }[],
  spec: string,
  cancelled: () => Promise<boolean> = async () => false,
  lastRound = true,
): Promise<{ jpeg: Uint8Array | null; good: boolean }> {
  const n = cuffButtonCount(spec);
  const cuff = (spec.match(/^Buttons On Sleeve Cuff: (.+)$/m) || [])[1] || "";
  const needCuff = !!n && !/button ?less/i.test(cuff);
  // Arc lapel check OFF (2026-11-11): since the bottom-closure photo
  // reference (#555) the pictures show the rounded closure, but the vision
  // check still called most of them a plain shawl, so it only caused slow,
  // paid redraws. ARC_CHECK=true turns it back on.
  const wantArc = env("ARC_CHECK", "") === "true" && /^Lapel Style: Arc Lapel$/m.test(spec);
  // Daniel 2026-11-11: 4 pictures per drawing (+4 more on a retry round) cost
  // "a fortune", so by default ONE picture is drawn and kept, with no checks or
  // extra rounds. IMAGE_PICTURES (1-4) turns the checked tries back on.
  const tries = needCuff || wantArc ? Math.max(1, Math.min(4, Number(env("IMAGE_PICTURES", "1")) || 1)) : 1;
  // One picture and nothing to check, or the last round: keep it as drawn.
  // Otherwise even a single picture is checked (about a cent), so a wrong one
  // makes the caller draw ONE more in the next round (Daniel 2026-11-11:
  // "make it accurate with only one draw").
  if ((!needCuff && !wantArc) || (tries === 1 && lastRound)) return { jpeg: await drawImage(prompt, images), good: true };
  const jacketOnly = /^Suit type: Jacket only/m.test(spec);
  const arcRef = images.find((r) => r.label === "lapel tip reference")?.blob || null;
  const results: { jpeg: Uint8Array; count: Count | null; arc: boolean | null }[] = [];
  // The chosen button stitching must show too (when the checker could tell).
  const wantStitch = stitchChoice(spec)?.key || "";
  const stitchOk = (c: Count | null) => !wantStitch || !!c && c.stitch === wantStitch;
  const cuffRight = (c: Count | null) => !needCuff || !!c && c.buttons === n && c.buttonholes === n && !c.loose && stitchOk(c);
  const arcRight = (a: boolean | null) => !wantArc || a !== false;
  // CPU is tight (the function is stopped after about 2 s of CPU, and
  // decoding a sheet for the cuff crop is the heavy part), so: once a winner
  // is found the other candidates are not checked, and for an Arc lapel the
  // cheap lapel check runs first and the cuff is only counted on sheets that
  // passed it. Two Arc drawings at once ran out of CPU on 2026-11-11.
  let decided = false;
  const winner = await new Promise<Uint8Array | null>((resolve) => {
    let left = tries;
    const timer = setTimeout(() => { decided = true; resolve(null); }, Number(env("ROUND_BUDGET_MS", "125000")));
    for (let t = 0; t < tries; t++) {
      drawImage(prompt, images)
        .then(async (d) => {
          if (decided) return;
          if (await cancelled()) {
            decided = true;
            clearTimeout(timer);
            resolve(null);
            return;
          }
          const arc = wantArc ? await arcTipOk(d, arcRef) : null;
          const count = needCuff && !decided && arcRight(arc) ? await countCuff(d, jacketOnly) : null;
          results.push({ jpeg: d, count, arc });
          if (!decided && cuffRight(count) && arcRight(arc)) {
            decided = true;
            clearTimeout(timer);
            resolve(d);
          }
        })
        .catch((e) => console.warn("Candidate failed", e))
        .finally(() => {
          if (--left === 0) {
            clearTimeout(timer);
            resolve(null);
          }
        });
    }
  });
  const counts = results.map((r) => r.count);
  if (needCuff) console.log("Cuff counts (want " + n + (wantStitch ? ", " + wantStitch + " stitch" : "") + "):", JSON.stringify(counts));
  if (wantArc) console.log("Arc lapel checks:", JSON.stringify(results.map((r) => r.arc)));
  if (winner) return { jpeg: winner, good: true };
  // Best wrong sheet: the arc lapel first (it is the shape of the whole
  // jacket), then the cuff as before.
  const pool = results.filter((r) => arcRight(r.arc)).length ? results.filter((r) => arcRight(r.arc)) : results;
  const best = !needCuff ? pool[0] :
    pool.find((r) => r.count && r.count.buttons === n && r.count.buttonholes === n && stitchOk(r.count)) ||
    pool.find((r) => r.count && r.count.buttons === n && r.count.buttonholes === n) ||
    pool.find((r) => r.count && r.count.buttons === n) || pool[0];
  return { jpeg: best ? best.jpeg : null, good: false };
}

const ROUNDS = () => Math.max(1, Math.min(3, Number(env("IMAGE_RETRY_ROUNDS", "2")) || 1));

// Starts the next drawing round in a fresh call of this function (its own
// 150 seconds), authorised by the service key the runtime provides.
async function chainRound(body: Record<string, unknown>) {
  const res = await fetch(SUPABASE_URL + "/functions/v1/generate-suit-image", {
    method: "POST",
    headers: { "content-type": "application/json", "x-internal-key": env("SUPABASE_SERVICE_ROLE_KEY") },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error("Could not start the next drawing round: " + res.status);
}

// ---------------------------------------------------------------------------
// Order rows
// ---------------------------------------------------------------------------
async function setRow(id: string, fields: Record<string, unknown>) {
  const { error } = await supabase
    .from("orders")
    .update({ ...fields, image_updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) console.error("Failed to update order", id, error);
}

// Marks the row "pending" if nobody else is drawing it. Returns the row when
// this call won the claim, else null (already done, or already in progress).
async function claim(id: string, force: boolean) {
  const staleBefore = new Date(Date.now() - STALE_PENDING_MS).toISOString();
  let q = supabase
    .from("orders")
    .update({ image_status: "pending", image_error: null, image_updated_at: new Date().toISOString() })
    .eq("id", id);
  if (!force) {
    q = q.or(
      "image_status.is.null,image_status.eq.failed,and(image_status.eq.pending,image_updated_at.lt." + staleBefore + ")",
    );
  }
  const { data, error } = await q.select("id, order_id, suit_type, visual_spec");
  if (error) throw new Error("Could not read order " + id + ": " + error.message);
  return data && data.length ? data[0] : null;
}

// Draws one sheet and stores it; returns its public URL, the prompt used and
// whether it passed the check (good=false: a wrong sheet, kept as the fallback
// while one more round is tried). null only when cancelled. A round after the
// first passes the first round's prompt (promptOverride) so it doesn't spend
// time and money writing it again.
async function drawSheet(raw: string, folder: string, name: string, lastRound = true, cancelled: () => Promise<boolean> = async () => false, promptOverride = ""): Promise<{ url: string; prompt: string; good: boolean } | null> {
  const { text: spec, swatches: allSwatches } = parseSpec(raw);
  // An unlined jacket shows no lining, so don't show the model a lining swatch.
  const unlined = /^Facing Style: No Lining/m.test(spec);
  const swatches = allSwatches.filter((r) => !(unlined && r.label.startsWith("lining")));
  const jacketOnly = /^Suit type: Jacket only/m.test(spec);
  const useLayout = env("USE_LAYOUT_REFERENCE", "false").toLowerCase() === "true";

  const isDrawing = (r: Ref) => r.label.startsWith("style ");
  // Slant cuff buttons: the catalog drawing's slant is too subtle for the
  // image model, so show it a bolder cuff illustration instead (falls back to
  // the drawing if that file can't be loaded).
  const cuffValue = (spec.match(/^Buttons On Sleeve Cuff: (.+)$/m) || [])[1] || "";
  const slantRef = cuffValue.match(/^(\d) Slant (Flat|Overlap) Button$/);
  const cuffRefSrc = slantRef ? "./assets/jacket-cuffref-slant" + (slantRef[2] === "Overlap" ? "overlap" : "") + slantRef[1] + ".jpg" : "";
  // "... With Slant Buttons" cuff styles: the buttons climb diagonally along a
  // slanted vent. The catalog drawing alone came out as a straight column, so
  // show one illustration of the whole cuff (vent, buttons and buttonholes)
  // in place of both cuff drawings (falls back to the drawings if it can't load).
  const cuffKey = cuffValue.match(/^(\d) (Slant )?(Flat|Overlap) Button$/);
  const ventRefSrc = cuffKey && /slant/i.test((spec.match(/^Sleeve Cuff Styles: (.+)$/m) || [])[1] || "")
    ? "./assets/jacket-cuffref-vent-" + (cuffKey[2] ? "slant" : "") + (cuffKey[3] === "Overlap" ? "overlap" : cuffKey[2] ? "" : "flat") + cuffKey[1] + ".jpg"
    : "";
  // Straight cuffs: with the catalog drawings (the cuff-style drawing always
  // shows three buttons) the model drew one button too many, so show one
  // illustration with exactly the chosen count in place of both drawings.
  const straightRefSrc = !ventRefSrc && cuffKey && !cuffKey[2]
    ? "./assets/jacket-cuffref-straight-" + (cuffKey[3] === "Overlap" ? "overlap" : "flat") + cuffKey[1] + ".jpg"
    : "";
  // "Bottom Sleeve Buttonhole": the same illustration with the lowest
  // buttonhole drawn green (scripts/cuffref_accent.py), so the model sees
  // which buttonhole gets the contrast thread instead of adding one.
  const accentRef = (src: string) => (src && bottomAccentThread(spec) ? src.replace(/\.jpg$/, "-accent.jpg") : src);
  const cuffImgSrc = accentRef(ventRefSrc || straightRefSrc);
  const ventImg = cuffImgSrc ? await loadRef({ label: "cuff reference", src: cuffImgSrc }) : null;
  // Diamond lapel: the catalog drawing alone kept coming out as a notch or
  // peak lapel, so show a bolder filled-in illustration instead (falls back
  // to the drawing if that file can't be loaded).
  // Arc lapel: drew as a classic shawl, so it gets a larger copy of Daniel's
  // own arc drawing (the one on the Lapel Style card), pockets removed.
  const lapelRefSrc = /^Lapel Style: Diamond Lapel$/m.test(spec) ? "./assets/jacket-lapelref-diamond.jpg"
    : /^Lapel Style: Arc Lapel$/m.test(spec) ? "./assets/jacket-lapelref-arc-v3.jpg" : "";
  // The lapel and cuff drawings go first: the model follows early images best.
  const FIRST = ["style Lapel Style", "style Buttons On Sleeve Cuff", "style Sleeve Cuff Styles"];
  const rank = (r: Ref) => (FIRST.includes(r.label) ? FIRST.indexOf(r.label) : FIRST.length);
  const drawings = swatches.filter(isDrawing).sort((a, b) => rank(a) - rank(b)).slice(0, 8);
  // Single welt hip pockets: a crop of the 3D model's welt (Daniel, 2026-10-28).
  const pocketRef: Ref[] = /^Lower Pockets: Flat Welt Pocket$/m.test(spec)
    ? [{ label: "pocket reference", src: "./assets/jacket-pocketref-flatwelt.jpg" }]
    : [];
  // Chest pocket: a close-up crop of its catalog drawing (catalog drawings of
  // the whole chest are not sent; they show a notch lapel).
  const hipRefSrc = HIP_REF[(spec.match(/^Lower Pockets: (.+)$/m) || [])[1] || ""];
  const hipRef: Ref[] = hipRefSrc ? [{ label: "hip pocket reference", src: hipRefSrc }] : [];
  const arcTipRef: Ref[] = /^Lapel Style: Arc Lapel$/m.test(spec)
    // The approved picture goes first: Daniel called it "perfect" (2026-11-11)
    // and asked for it every time. It is in the generator's own style, so the
    // model copies its closure more reliably than the photo alone.
    ? [{ label: "arc approved reference", src: "./assets/jacket-lapelref-arc-approved.jpg" },
      { label: "lapel tip reference", src: "./assets/jacket-lapelref-arc-closure.jpg" }]
    : [];
  const chestRefSrc = CHEST_REF[(spec.match(/^Chest Pocket: (.+)$/m) || [])[1] || ""];
  const chestRef: Ref[] = chestRefSrc ? [{ label: "chest pocket reference", src: chestRefSrc }] : [];
  const stitch = stitchChoice(spec);
  const stitchRef: Ref[] = stitch ? [{ label: "stitch reference", src: stitch.ref }] : [];
  // Photos: the fabric first, then the button (it was drawn as a made-up
  // button when it came after the lining), then the rest.
  const swatchRank = (r: Ref) => (r.label === "fabric" ? 0 : r.label === "button" ? 1 : 2);
  const refs = drawings.filter((r) => rank(r) < FIRST.length)
    .concat(arcTipRef, hipRef, chestRef, pocketRef, stitchRef, swatches.filter((r) => !isDrawing(r)).sort((a, b) => swatchRank(a) - swatchRank(b)).slice(0, 5), drawings.filter((r) => rank(r) >= FIRST.length));
  // The slant cuff illustration shows the whole closed cuff with the right
  // count, so the "Sleeve Cuff Styles" catalog drawing (a different number of
  // buttons, one corner folded open) is left out: with both, five buttons
  // came out as six.
  const slantImg = !ventImg && cuffRefSrc ? await loadRef({ label: "cuff reference", src: accentRef(cuffRefSrc) }) : null;
  const loadOne = async (r: Ref) =>
    ventImg && r.label === "style Buttons On Sleeve Cuff" ? null :
    (ventImg && r.label === "style Sleeve Cuff Styles" && ventImg) ||
    (slantImg && r.label === "style Buttons On Sleeve Cuff" && slantImg) ||
    (slantImg && r.label === "style Sleeve Cuff Styles" ? null :
    (lapelRefSrc && r.label === "style Lapel Style" && (await loadRef({ label: "lapel reference", src: lapelRefSrc }))) ||
    loadRef(r));
  const loaded = (await Promise.all(refs.map(loadOne))).filter(
    (x): x is { label: string; blob: Blob } => !!x,
  );
  const layoutImg = useLayout ? await loadRef({ label: "layout example", src: LAYOUT_REFERENCE }) : null;
  const images = (layoutImg ? [layoutImg] : []).concat(loaded);

  console.log("Reference images sent:", JSON.stringify(images.map((r) => r.label)));
  const layout = layoutFor(jacketOnly, spec);
  const notes = refsNote(loaded, !!layoutImg, spec);
  const buttonPhoto = loaded.some((r) => r.label === "button");
  const key = keyDetails(spec, loaded.some((r) => r.label.startsWith("lining (customer")), buttonPhoto);
  const prompt = promptOverride || (key ? key + "\n\n" : "") + (await writePrompt(layout, notes, describeSpec(spec))) + "\n\n" + fixedRules(spec, buttonPhoto);
  if (await cancelled()) return null;
  const { jpeg, good } = await drawChecked(prompt, images, spec, cancelled, lastRound);
  if (await cancelled()) return null;
  if (!jpeg) throw new Error("No picture was drawn in time");

  const path = folder + "/" + name + "-" + Date.now() + ".jpg";
  const up = await supabase.storage.from(BUCKET).upload(path, jpeg, { contentType: "image/jpeg", upsert: true });
  if (up.error) throw new Error("Storage upload failed: " + up.error.message);
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  return { url: data.publicUrl, prompt, good: good || lastRound };
}

// The function is stopped about 150 s after it starts (free plan), with no
// chance to save anything: on 2026-11-15 a second-round picture was cut off
// that way and the preview stayed "drawing" forever. So a round gives up a
// little before that and falls back to the first round's picture (or fails
// with a message). The drawing already sent to OpenAI is still billed.
const ROUND_DEADLINE_MS = () => Math.max(60000, Number(env("ROUND_DEADLINE_MS", "138000")) || 138000);
class RoundTimeout extends Error {}
function withDeadline<T>(work: Promise<T>, startedAt: number): Promise<T> {
  const left = ROUND_DEADLINE_MS() - (Date.now() - startedAt);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new RoundTimeout("The drawing took too long")), Math.max(1000, left));
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

async function generate(row: { id: string; order_id: string | null; suit_type: string | null; visual_spec: string | null }, round = 1, reuse = true) {
  const startedAt = Date.now();
  // Round 2+: the first round's (wrong) picture and prompt, saved on the row.
  let fallback: { image_url: string | null; image_prompt: string | null } | null = null;
  // Admin "Cancel" (Daniel 2026-11-29): image_status "cancelled" stops the
  // drawing (what's already sent to OpenAI is still billed) and the picture
  // the order had before comes back.
  const cancelled = async () => {
    const { data } = await supabase.from("orders").select("image_status").eq("id", row.id).maybeSingle();
    return data?.image_status === "cancelled";
  };
  let before: { image_url: string | null; image_prompt: string | null } | null = null;
  if (round === 1) {
    const { data } = await supabase.from("orders").select("image_url, image_prompt").eq("id", row.id).maybeSingle();
    before = data || null;
  }
  const keepOld = async () => {
    console.log("Order picture cancelled", row.id);
    if (!before?.image_url) return; // stays "cancelled": never drawn again by itself
    await setRow(row.id, { image_status: "done", image_url: before.image_url, image_prompt: before.image_prompt, image_error: "Redraw cancelled" });
  };
  try {
    const raw = (row.visual_spec || "").trim();
    if (!raw) throw new Error("This order has no visual_spec (placed before the image feature was set up)");
    // The customer already has a finished picture of exactly this suit
    // (Generate My Suit before ordering): use it instead of paying for a new
    // one (Daniel 2026-11-29). Not for the admin's Redraw.
    if (round === 1 && reuse) {
      const { data: same } = await supabase.from("suit_previews")
        .select("image_url, image_prompt")
        .eq("visual_spec", row.visual_spec || "")
        .eq("status", "done")
        .not("image_url", "is", null)
        .order("updated_at", { ascending: false })
        .limit(1);
      if (same && same[0]?.image_url) {
        console.log("Order picture reused from a preview", row.id);
        await setRow(row.id, { image_status: "done", image_url: same[0].image_url, image_prompt: same[0].image_prompt, image_error: null });
        return;
      }
    }
    if (round > 1) {
      const { data } = await supabase.from("orders").select("image_url, image_prompt").eq("id", row.id).maybeSingle();
      fallback = data || null;
    }
    if (await cancelled()) return await keepOld();
    const r = await withDeadline(drawSheet(raw, row.order_id || row.id, row.id, round >= ROUNDS(), cancelled, fallback?.image_prompt || ""), startedAt);
    if (await cancelled()) return await keepOld();
    if (!r) return;
    const { url, prompt, good } = r;
    if (!good) {
      // Keep the wrong picture as the fallback, then draw ONE more.
      await setRow(row.id, { image_status: "pending", image_url: url, image_prompt: prompt });
      await chainRound({ retry: "order", id: row.id, round: round + 1 });
      return;
    }
    await setRow(row.id, { image_status: "done", image_url: url, image_prompt: prompt, image_error: null });
  } catch (err) {
    if (await cancelled()) return await keepOld();
    const msg = err instanceof Error ? err.message : String(err);
    console.error("Suit image failed for", row.id, "round", round, msg);
    if (fallback?.image_url) {
      await setRow(row.id, { image_status: "done", image_error: ("Round " + round + ": " + msg).slice(0, 1000) });
      return;
    }
    await setRow(row.id, { image_status: "failed", image_error: msg.slice(0, 1000) });
  }
}

// A finished "Generate My Suit" picture is emailed to the customer who drew
// it (send-suit-preview: one email per design, none for redraws or admins).
// It never draws anything, so it adds no picture cost.
async function emailPreview(id: string, brand: string) {
  try {
    const res = await fetch(SUPABASE_URL + "/functions/v1/send-suit-preview", {
      method: "POST",
      headers: { "content-type": "application/json", "x-webhook-secret": env("WEBHOOK_SECRET") },
      body: JSON.stringify({ preview_id: id, brand }),
    });
    console.log("Preview email", id, res.status, (await res.text()).slice(0, 200));
  } catch (e) {
    console.warn("Preview email failed", id, e);
  }
}
const brandId = (b: unknown) => (b === "sw" ? "sw" : "scott");

async function generatePreview(id: string, raw: string, round = 1, brand = "scott", oneRound = false, email = true) {
  const set = async (fields: Record<string, unknown>) => {
    const { error } = await supabase
      .from("suit_previews")
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) console.error("Failed to update preview", id, error);
  };
  const cancelled = async () => {
    const { data } = await supabase.from("suit_previews").select("status").eq("id", id).maybeSingle();
    return data?.status === "cancelled";
  };
  const startedAt = Date.now();
  // Round 2+: the first round's (wrong) picture and prompt, saved on the row.
  let fallback: { image_url: string | null; image_prompt: string | null } | null = null;
  // A redraw keeps the old picture on the row while it draws. If the admin
  // cancels (Daniel 2026-11-29), that old picture is shown again.
  let before: string | null = null;
  if (round === 1) {
    const { data } = await supabase.from("suit_previews").select("image_url").eq("id", id).maybeSingle();
    before = data?.image_url || null;
  }
  const keepOld = async () => {
    if (!before) return;
    await supabase.from("suit_previews")
      .update({ status: "done", image_url: before, image_error: "Redraw cancelled", updated_at: new Date().toISOString() })
      .eq("id", id).eq("status", "cancelled");
  };
  try {
    if (await cancelled()) return await keepOld();
    if (round > 1) {
      const { data } = await supabase.from("suit_previews").select("image_url, image_prompt").eq("id", id).maybeSingle();
      fallback = data || null;
    }
    const r = await withDeadline(drawSheet(raw, "previews", id, oneRound || round >= ROUNDS(), cancelled, fallback?.image_prompt || ""), startedAt);
    if (await cancelled()) {
      console.log("Preview cancelled", id);
      return await keepOld();
    }
    if (!r) return;
    const { url, prompt, good } = r;
    if (!good) {
      // Keep the wrong picture as the fallback, then draw ONE more.
      await set({ status: "pending", image_url: url, image_prompt: prompt });
      await chainRound({ retry: "preview", id, round: round + 1, brand, no_email: !email });
      return;
    }
    await set({ status: "done", image_url: url, image_prompt: prompt, image_error: null });
    if (email) await emailPreview(id, brand);
  } catch (err) {
    if (await cancelled()) return await keepOld();
    const msg = err instanceof Error ? err.message : String(err);
    console.error("Suit preview failed for", id, "round", round, msg);
    if (fallback?.image_url) {
      await set({ status: "done", image_error: ("Round " + round + ": " + msg).slice(0, 1000) });
      if (email) await emailPreview(id, brand);
      return;
    }
    await set({ status: "failed", image_error: msg.slice(0, 1000) });
  }
}

async function visitorKey(req: Request): Promise<string> {
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
  const bytes = new TextEncoder().encode(ip + "|" + env("SUPABASE_SERVICE_ROLE_KEY").slice(-16));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

async function countSince(filter: Record<string, string> | null, sinceIso: string): Promise<number> {
  let q = supabase.from("suit_previews").select("id", { count: "exact", head: true }).gte("created_at", sinceIso);
  if (filter) for (const [k, v] of Object.entries(filter)) q = q.eq(k, v);
  const { count, error } = await q;
  if (error) throw new Error("Preview count failed: " + error.message);
  return count || 0;
}

// The signed-in customer's account id from the request's sign-in token, or
// null for a guest (no token, expired token, or the anon key). Only signed-in
// customers can have a picture drawn; guests can still order without one.
async function requestUserId(req: Request): Promise<string | null> {
  const m = (req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  try {
    const { data, error } = await supabase.auth.getUser(m[1]);
    return error || !data?.user ? null : data.user.id;
  } catch {
    return null;
  }
}

// True when the account is listed in public.admins (see
// supabase/sql/6_admin_account.sql). Admins skip the picture limits. Any
// problem (table not created yet) means "not admin".
async function isAdmin(userId: string): Promise<boolean> {
  try {
    const { data: row } = await supabase.from("admins").select("user_id").eq("user_id", userId).maybeSingle();
    return !!row;
  } catch {
    return false;
  }
}

// Extra pictures Daniel granted this account for a while (public.preview_allowances,
// supabase/sql/26_extra_suit_pictures.sql), added to its daily limit until they
// expire. Any problem means no extra.
async function extraPictures(userId: string): Promise<number> {
  try {
    const { data: row } = await supabase
      .from("preview_allowances")
      .select("extra")
      .eq("user_id", userId)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    return Math.max(0, Number(row?.extra) || 0);
  } catch {
    return 0;
  }
}

const SIGN_IN_NEEDED = () => json({ status: "signin", error: "Sign in to have your suit drawn" }, 401);

async function startPreview(req: Request, raw: string, brand = "scott", forUser = ""): Promise<Response> {
  if (!looksLikeSuitSpec(raw)) return json({ error: "Not a suit description" }, 400);
  const userId = await requestUserId(req);
  if (!userId) return SIGN_IN_NEEDED();
  // Admin "Design a Suit for a Client" (Daniel, 2026-11-18): the picture is
  // saved on the CLIENT's account (their My Designs), still one picture per
  // design, and no automatic email: Daniel sends it with "Email picture to
  // client" when he's happy with it.
  if (forUser) {
    if (!UUID.test(forUser) || !(await isAdmin(userId))) return json({ error: "Only the shop admin can design for a client" }, 403);
    const { data: client } = await supabase.auth.admin.getUserById(forUser);
    if (!client?.user) return json({ error: "That client couldn't be found" }, 404);
    const { data, error } = await supabase
      .from("suit_previews")
      .insert({ visitor: await visitorKey(req), user_id: forUser, visual_spec: raw, status: "pending" })
      .select("id")
      .single();
    if (error || !data) return json({ error: "Could not start" }, 500);
    const p = runInBackground(generatePreview(data.id, raw, 1, brand, false, false));
    // @ts-ignore see runInBackground
    if (typeof EdgeRuntime === "undefined") await p;
    return json({ status: "pending", preview_id: data.id }, 202);
  }
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const visitor = await visitorKey(req);
  // Each account gets PREVIEW_PER_ACCOUNT_PER_DAY pictures (3 by default,
  // Daniel's rule); the other limits are off unless set. None of them apply
  // to the shop admin.
  const admin = await isAdmin(userId);
  const baseAccount = Number(env("PREVIEW_PER_ACCOUNT_PER_DAY", "3"));
  const perAccount = admin || baseAccount <= 0 ? 0 : baseAccount + (await extraPictures(userId));
  if (perAccount > 0 && (await countSince({ user_id: userId }, since)) >= perAccount) return json({ status: "limit", scope: "account" }, 429);
  const perVisitor = admin ? 0 : Number(env("PREVIEW_PER_VISITOR_PER_DAY", "0"));
  const perDay = admin ? 0 : Number(env("PREVIEW_PER_DAY", "0"));
  if (perVisitor > 0 && (await countSince({ visitor }, since)) >= perVisitor) return json({ status: "limit", scope: "visitor" }, 429);
  if (perDay > 0 && (await countSince(null, since)) >= perDay) return json({ status: "limit", scope: "day" }, 429);
  const { data, error } = await supabase
    .from("suit_previews")
    .insert({ visitor, user_id: userId, visual_spec: raw, status: "pending" })
    .select("id")
    .single();
  if (error || !data) return json({ error: "Could not start" }, 500);
  const p = runInBackground(generatePreview(data.id, raw, 1, brand));
  // @ts-ignore see runInBackground
  if (typeof EdgeRuntime === "undefined") await p;
  return json({ status: "pending", preview_id: data.id }, 202);
}

async function checkPreview(id: string): Promise<Response> {
  const { data, error } = await supabase
    .from("suit_previews")
    .select("status, image_url, updated_at")
    .eq("id", id)
    .maybeSingle();
  if (error) return json({ error: "Lookup failed" }, 500);
  if (!data) return json({ error: "Not found" }, 404);
  let status = data.status;
  // A round is stopped after about 150 s, so a preview still "pending" 3
  // minutes after its last update was cut off: show the first round's picture
  // if there is one, else say it failed (and record that on the row).
  if (status === "pending" && Date.now() - Date.parse(data.updated_at) > PREVIEW_STALE_MS) {
    status = data.image_url ? "done" : "failed";
    await supabase.from("suit_previews")
      .update({ status, image_error: "Drawing was cut off", updated_at: new Date().toISOString() })
      .eq("id", id).eq("status", "pending");
  }
  if (status === "cancelled") status = "failed";
  return json({ status, image_url: status === "done" ? data.image_url : null });
}

// Copies a finished preview onto the order row it became, if the order's
// suit is the same suit that was previewed.
async function attachPreview(previewId: string, orderId: string, suitNumber: number): Promise<Response> {
  const [{ data: prev }, { data: rows }] = await Promise.all([
    supabase.from("suit_previews").select("status, image_url, image_prompt, visual_spec").eq("id", previewId).maybeSingle(),
    supabase
      .from("orders")
      .select("id, image_status, visual_spec")
      .eq("order_id", orderId)
      .eq("suit_number", suitNumber)
      .limit(1),
  ]);
  const row = rows && rows[0];
  if (!prev || !row) return json({ error: "Not found" }, 404);
  if (row.image_status === "done") return json({ status: "done" });
  if (prev.status !== "done" || specCore(prev.visual_spec) !== specCore(row.visual_spec || "")) {
    return json({ status: "not_attached" });
  }
  await setRow(row.id, { image_status: "done", image_url: prev.image_url, image_prompt: prev.image_prompt, image_error: null });
  return json({ status: "done" });
}

function runInBackground(work: Promise<unknown>) {
  const p = work.catch((e) => console.error(e));
  // @ts-ignore EdgeRuntime is provided by Supabase's runtime.
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(p);
  return p;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Bad JSON" }, 400);
  }

  if (body?.ping) return json({ ok: true, ready: !!env("OPENAI_API_KEY") });

  // Before the order: previews of the suit being designed.
  if (body?.preview) {
    if (!env("OPENAI_API_KEY")) return json({ status: "unavailable" }, 503);
    return startPreview(req, String(body?.visual_spec || "").trim(), brandId(body?.brand), String(body?.for_user || ""));
  }
  // Admin "Email picture to client": sends a finished picture drawn for a
  // client (see startPreview) to that client. Sends what exists; never draws.
  if (body?.preview_email) {
    const id = String(body.preview_email);
    if (!UUID.test(id)) return json({ error: "Bad id" }, 400);
    const userId = await requestUserId(req);
    if (!userId) return SIGN_IN_NEEDED();
    if (!(await isAdmin(userId))) return json({ error: "Only the shop admin can send this" }, 403);
    const res = await fetch(SUPABASE_URL + "/functions/v1/send-suit-preview", {
      method: "POST",
      headers: { "content-type": "application/json", "x-webhook-secret": env("WEBHOOK_SECRET") },
      body: JSON.stringify({ preview_id: id, brand: brandId(body?.brand), force: true, by_shop: true }),
    });
    const out = await res.json().catch(() => ({}));
    return json(out, res.ok ? 200 : 502);
  }
  // Admin "Cancel" on the preview page: no further drawing rounds for this
  // preview. Pictures already being drawn are still billed by OpenAI.
  if (body?.preview_cancel) {
    const id = String(body.preview_cancel);
    if (!UUID.test(id)) return json({ error: "Bad id" }, 400);
    const userId = await requestUserId(req);
    if (!userId) return SIGN_IN_NEEDED();
    const { data: row } = await supabase.from("suit_previews").select("user_id, status").eq("id", id).maybeSingle();
    if (!row) return json({ error: "Not found" }, 404);
    if (row.user_id !== userId && !(await isAdmin(userId))) return json({ error: "Not yours" }, 403);
    if (row.status === "pending") {
      await supabase.from("suit_previews").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", id).eq("status", "pending");
    }
    return json({ status: "cancelled" });
  }
  // Admin "Cancel" on an order's Redraw picture (Daniel 2026-11-29).
  if (body?.order_cancel) {
    const oid = String(body?.order_id || "");
    const n = Number(body?.suit_number);
    if (!UUID.test(oid) || !Number.isInteger(n) || n < 1 || n > 50) return json({ error: "Bad request" }, 400);
    const userId = await requestUserId(req);
    if (!userId) return SIGN_IN_NEEDED();
    if (!(await isAdmin(userId))) return json({ error: "Admins only" }, 403);
    await supabase.from("orders")
      .update({ image_status: "cancelled", image_updated_at: new Date().toISOString() })
      .eq("order_id", oid).eq("suit_number", n).eq("image_status", "pending");
    return json({ status: "cancelled" });
  }
  // My Account > My Designs (Daniel, 2026-11-17): the signed-in customer's
  // own finished pictures, newest first, one per design (redraws of the same
  // suit collapse to the newest). Read only: never starts a drawing.
  if (body?.my_previews) {
    const userId = await requestUserId(req);
    if (!userId) return SIGN_IN_NEEDED();
    const { data, error } = await supabase
      .from("suit_previews")
      .select("id, created_at, image_url, visual_spec")
      .eq("user_id", userId)
      .eq("status", "done")
      .not("image_url", "is", null)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) return json({ error: "Lookup failed" }, 500);
    const seen = new Set<string>();
    const designs = [];
    for (const r of data || []) {
      if (!r.image_url || !r.visual_spec) continue;
      const core = specCore(String(r.visual_spec));
      if (seen.has(core)) continue;
      seen.add(core);
      designs.push(r);
      if (designs.length >= 60) break;
    }
    return json({ designs });
  }
  // Admin (Daniel, 2026-11-18): customers' recent pictures, and redraw one
  // in place (same row, so the customer's cart and My Designs get the new
  // picture). Exactly ONE drawing, with today's prompt wording.
  if (body?.admin_previews || body?.preview_redraw) {
    const userId = await requestUserId(req);
    if (!userId) return SIGN_IN_NEEDED();
    if (!(await isAdmin(userId))) return json({ error: "Admins only" }, 403);
    if (body?.preview_redraw) {
      const id = String(body.preview_redraw);
      if (!UUID.test(id)) return json({ error: "Bad id" }, 400);
      const { data: prev } = await supabase.from("suit_previews").select("status, visual_spec").eq("id", id).maybeSingle();
      if (!prev?.visual_spec) return json({ error: "Not found" }, 404);
      if (prev.status === "pending") return json({ status: "pending", preview_id: id }, 202);
      await supabase.from("suit_previews")
        .update({ status: "pending", image_error: null, updated_at: new Date().toISOString() })
        .eq("id", id);
      const p = runInBackground(generatePreview(id, String(prev.visual_spec), 1, brandId(body?.brand), true));
      // @ts-ignore see runInBackground
      if (typeof EdgeRuntime === "undefined") await p;
      return json({ status: "pending", preview_id: id }, 202);
    }
    const { data: admins } = await supabase.from("admins").select("user_id");
    const skip = new Set(((admins || []) as any[]).map((a) => String(a.user_id)));
    const { data: rows, error } = await supabase
      .from("suit_previews")
      .select("id, created_at, updated_at, status, image_url, user_id, visual_spec")
      .not("user_id", "is", null)
      .in("status", ["done", "pending"])
      .order("created_at", { ascending: false })
      .limit(80);
    if (error) return json({ error: "Lookup failed" }, 500);
    const list = ((rows || []) as any[]).filter((r) => !skip.has(String(r.user_id))).slice(0, 30);
    const ids = [...new Set(list.map((r) => String(r.user_id)))];
    const { data: people } = ids.length
      ? await supabase.from("profiles").select("id, full_name, email").in("id", ids)
      : { data: [] };
    const who = new Map<string, string>(((people || []) as any[]).map((x) => [String(x.id), String(x.full_name || x.email || "")]));
    const fab = (spec: string) => ((spec.match(/^Fabric: ([^(\n]+)/m) || [])[1] || "").trim();
    return json({
      previews: list.map((r) => ({
        id: r.id, created_at: r.created_at, status: r.status, image_url: r.image_url,
        customer: who.get(String(r.user_id)) || "", fabric: fab(String(r.visual_spec || "")),
      })),
    });
  }
  if (body?.preview_check) {
    const id = String(body.preview_check);
    return UUID.test(id) ? checkPreview(id) : json({ error: "Bad id" }, 400);
  }
  if (body?.attach) {
    const id = String(body.attach);
    const oid = String(body?.order_id || "");
    const n = Number(body?.suit_number);
    if (!UUID.test(id) || !UUID.test(oid) || !Number.isInteger(n) || n < 1 || n > 50) return json({ error: "Bad request" }, 400);
    return attachPreview(id, oid, n);
  }

  // The next drawing round (chainRound), from this function itself.
  const internal = req.headers.get("x-internal-key") || "";
  if (internal) {
    if (internal !== env("SUPABASE_SERVICE_ROLE_KEY")) return json({ error: "Unauthorized" }, 401);
    const id = String(body?.id || "");
    const round = Math.max(2, Number(body?.round) || 2);
    if (!UUID.test(id)) return json({ error: "Bad id" }, 400);
    let work: Promise<unknown> | null = null;
    if (body?.retry === "order") {
      const { data: row } = await supabase.from("orders").select("id, order_id, suit_type, visual_spec").eq("id", id).maybeSingle();
      if (row) work = generate(row, round);
    } else if (body?.retry === "preview") {
      const { data: prev } = await supabase.from("suit_previews").select("visual_spec").eq("id", id).maybeSingle();
      if (prev?.visual_spec) work = generatePreview(id, String(prev.visual_spec), round, brandId(body?.brand), false, body?.no_email !== true);
    }
    if (!work) return json({ error: "Not found" }, 404);
    const p = runInBackground(work);
    // @ts-ignore see runInBackground
    if (typeof EdgeRuntime === "undefined") await p;
    return json({ started: true }, 202);
  }

  // Shop / database-trigger path (needs the secret).
  const secret = env("WEBHOOK_SECRET");
  if (req.headers.get("x-webhook-secret")) {
    if (!secret || req.headers.get("x-webhook-secret") !== secret) return json({ error: "Unauthorized" }, 401);
    const id: string | undefined = body?.record?.id || body?.id;
    if (!id) return json({ error: "Missing order id" }, 400);
    const row = await claim(id, body?.force === true);
    if (row) {
      const p = runInBackground(generate(row, 1, body?.force !== true));
      // @ts-ignore see runInBackground
      if (typeof EdgeRuntime === "undefined") await p;
    }
    return json({ accepted: id, started: !!row }, 202);
  }

  // Customer path: order_id (random UUID from their browser) + suit number.
  const orderId = String(body?.order_id || "");
  const suitNumber = Number(body?.suit_number);
  if (!UUID.test(orderId) || !Number.isInteger(suitNumber) || suitNumber < 1 || suitNumber > 50) {
    return json({ error: "Missing order" }, 400);
  }
  const { data: rows, error } = await supabase
    .from("orders")
    .select("id, image_status, image_url, image_updated_at")
    .eq("order_id", orderId)
    .eq("suit_number", suitNumber)
    .limit(1);
  if (error) return json({ error: "Lookup failed" }, 500);
  const found = rows && rows[0];
  if (!found) return json({ error: "Order not found" }, 404);

  if (body?.check || found.image_status === "done") {
    let status = found.image_status || "none";
    if (status === "pending" && found.image_updated_at && Date.now() - Date.parse(found.image_updated_at) > STALE_PENDING_MS) {
      // Cut off: the first round's picture if there is one.
      status = found.image_url ? "done" : "failed";
    }
    if (status === "cancelled") status = "failed";
    return json({ status, image_url: status === "done" ? found.image_url : null });
  }

  if (!env("OPENAI_API_KEY")) return json({ status: "unavailable" }, 503);
  const who = await requestUserId(req);
  if (!who) return SIGN_IN_NEEDED();
  const row = await claim(found.id, false);
  if (row) {
    // Admin "Redraw picture" asks for a fresh drawing, not a reused preview.
    const fresh = body?.redraw === true && (await isAdmin(who));
    const p = runInBackground(generate(row, 1, !fresh));
    // @ts-ignore see runInBackground
    if (typeof EdgeRuntime === "undefined") await p;
  }
  return json({ status: "pending" }, 202);
});
