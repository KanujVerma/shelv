// src/mount-case.js
import { mountClientPortal } from "../client/view.js";
import { createSyntheticClientRequests as sharedSyntheticClientRequests } from "../preview/synthetic-requests.js";
import { createCheckinPreviewStore as sharedCheckinPreviewStore, createCheckinPreviewRequest as sharedCheckinPreviewRequest } from "../features/checkins/fixtures.js";
import { createPaymentPreviewStore as sharedPaymentPreviewStore, createPaymentPreviewRequest as sharedPaymentPreviewRequest, syncPaymentPreviewProposal as sharedPaymentProposalSync } from "../features/payments/fixtures.js";

// src/mount-case.js
import { mountPaymentsPanel } from "../features/payments/index.js";

// src/mount-case.js
import { mountCheckinsPanel } from "../features/checkins/index.js";
function mountSyntheticCase(root, { identity, presentation }) {
  const paymentStore = sharedPaymentPreviewStore({ publicationVersion: 1, recommendationId: "none", unitPriceCents: 0 });
  const checkinStore = sharedCheckinPreviewStore();
  Object.assign(checkinStore, { revision: 0, nextCheckinOn: null, reports: [], notes: [] });
  const fixture = sharedSyntheticClientRequests({ identity, presentation, onChange: view => sharedPaymentProposalSync(paymentStore,view) });
  sharedPaymentProposalSync(paymentStore,fixture.read());
  const paymentRequest = sharedPaymentPreviewRequest({ mode: "client", store: paymentStore }), checkinRequest = sharedCheckinPreviewRequest({ mode: "client", store: checkinStore });
  const mountFeature = (kind, host, options) => {
    if (kind === "payments" && fixture.read().orderProposal.subtotalCents === null) {
      host.innerHTML = '<div class="advisor-empty"><h2>Price confirmation needed</h2><p>Your optional selection is in your cart. Its price must be confirmed before a quote is prepared.</p></div>';
      return () => {
      };
    }
    return kind === "payments" ? mountPaymentsPanel(host, { ...options, request: paymentRequest }) : mountCheckinsPanel(host, { ...options, request: checkinRequest });
  };
  return mountClientPortal(root, { request: fixture.core, mountFeature, onSignOut: () => {
    location.href = "../";
  }, clientId: fixture.clientId, preview: true, account:{displayName:identity.displayName}, readCheckinStatus:options=>checkinRequest({action:'client_read'},options), avatar: identity.avatar, capabilities: identity.capabilities, productLabels: fixture.productLabels });
}

// src/approved-maya-data.js
var intro = "We\u2019ll keep the basics that already feel comfortable, pause the extra morning serums and introduce azelaic acid on its own.";
var products = {
  "moisturizer": {
    "brand": "CeraVe PM",
    "variant": "Facial Moisturizing Lotion",
    "name": "CeraVe PM Facial Moisturizing Lotion",
    "label": "KEEP",
    "image": "../assets/cerave-pm-product-official.jpg",
    "url": "https://www.cerave.com/skincare/moisturizers/pm-facial-moisturizing-lotion",
    "detail": "Your CeraVe has felt comfortable for months, and your basic routine sits well under makeup. I\u2019d keep that dependable part of your routine while we introduce the treatment. The pilling shows up on some serum mornings, so removing those extra layers is a better first test than assuming your moisturizer needs replacing.",
    "fact": "The brand lists ceramides, niacinamide and hyaluronic acid in this facial lotion.",
    "price": 14.99,
    "size": "3 fl oz",
    "priceSource": "https://www.target.com/p/-/A-13977966",
    "priceCheckedOn": "2026-10-20"
  },
  "cleanser": {
    "brand": "CeraVe",
    "variant": "Hydrating Facial Cleanser",
    "name": "CeraVe Hydrating Facial Cleanser",
    "label": "FINISH THIS BOTTLE",
    "image": "../assets/cerave-hydrating-facial-cleanser.jpg",
    "url": "https://www.cerave.com/skincare/cleansers/hydrating-facial-cleanser",
    "detail": "Your CeraVe cleanser is comfortable, so I\u2019d finish the bottle first. For your next bottle, I\u2019d try Aveeno Daily Moisturizing Facial Cleanser: $11.60 at Walmart for 12 fl oz, compared with $13.79 at Target for the same size. Both are fragrance-free. Aveeno uses a foaming oat-based formula instead of CeraVe\u2019s creamier wash, but the saving only matters if it leaves your skin just as comfortable.",
    "fact": "A non-foaming facial cleanser with ceramides and hyaluronic acid.",
    "price": 13.79,
    "size": "12 fl oz / 355 mL",
    "priceSource": "https://www.target.com/p/-/A-13977968",
    "priceCheckedOn": "2026-10-20"
  },
  "remover": {
    "brand": "Bioderma",
    "variant": "Sensibio H2O",
    "name": "Bioderma Sensibio H2O",
    "label": "KEEP",
    "image": "images/bioderma.jpg",
    "url": "https://www.bioderma.us/en/p/sensibio-h2o-micellar-water.html",
    "detail": "Bioderma is already taking your makeup off comfortably. I\u2019d keep it and use a well-soaked soft pad with a light touch before your cleanser.",
    "fact": "The brand describes Sensibio H2O as a micellar cleansing and makeup-removing water.",
    "price": 20.99,
    "size": "16.9 fl oz / 500 mL",
    "priceSource": "https://www.target.com/p/-/A-82287056",
    "priceCheckedOn": "2026-10-20"
  },
  "sunscreen": {
    "brand": "La Roche-Posay",
    "variant": "Anthelios UV Control Sunscreen SPF 50",
    "name": "La Roche-Posay Anthelios UV Control Sunscreen SPF 50",
    "label": "KEEP",
    "image": "images/lrp-anthelios-uv-control-official.webp",
    "url": "https://www.laroche-posay.us/our-products/sun/face-sunscreen/anthelios-uv-control-sunscreen-spf-50-3606000622111.html",
    "price": 39.99,
    "priceSource": "https://www.laroche-posay.us/our-products/sun/face-sunscreen/anthelios-uv-control-sunscreen-spf-50-3606000622111.html",
    "size": "1.7 fl oz / 50 mL",
    "detail": "Your sunscreen works well with your basic routine. I\u2019d keep it and focus on the serum layering that sometimes makes you use less of it. With the brown marks as our priority, I want sun protection to be the step you can apply properly, rather than the one you cut back to make makeup sit better.",
    "fact": "US formula reference: daily facial sunscreen, SPF 50. This bottle isn\u2019t labeled water-resistant.",
    "imageNote": "Official product image and reference price \xB7 checked Oct 20, 2026"
  },
  "ha": {
    "brand": "The Ordinary",
    "variant": "Hyaluronic Acid 2% + B5 (with Ceramides)",
    "name": "The Ordinary Hyaluronic Acid 2% + B5 (with Ceramides)",
    "label": "PAUSE",
    "image": "images/ha.png",
    "url": "https://theordinary.com/en-us/hyaluronic-acid-2-b5-serum-with-ceramides-100637.html",
    "detail": "You\u2019ve been layering these on some mornings without a clear sense of what each adds. I\u2019d pause both while we simplify the routine. Hyaluronic acid and niacinamide can be used together; this is about seeing whether those extra product layers are making sunscreen and makeup harder to wear.",
    "fact": "A hydration-focused serum. Hyaluronic acid is a different ingredient category from the glycolic exfoliant.",
    "price": 9.9,
    "size": "30 mL",
    "priceSource": "https://theordinary.com/en-us/hyaluronic-acid-2-b5-serum-with-ceramides-100637.html",
    "priceCheckedOn": "2026-10-20"
  },
  "niacinamide": {
    "brand": "The Ordinary",
    "variant": "Niacinamide 10% + Zinc 1%",
    "name": "The Ordinary Niacinamide 10% + Zinc 1%",
    "label": "PAUSE",
    "image": "images/niacinamide.png",
    "url": "https://theordinary.com/en-us/niacinamide-10-zinc-1-serum-100436.html",
    "detail": "You\u2019ve been layering these on some mornings without a clear sense of what each adds. I\u2019d pause both while we simplify the routine. Hyaluronic acid and niacinamide can be used together; this is about seeing whether those extra product layers are making sunscreen and makeup harder to wear.",
    "fact": "The brand lists niacinamide and zinc PCA in this water-based serum.",
    "price": 6,
    "size": "30 mL",
    "priceSource": "https://theordinary.com/en-us/niacinamide-10-zinc-1-serum-100436.html",
    "priceCheckedOn": "2026-10-20"
  },
  "glycolic": {
    "brand": "The Ordinary",
    "variant": "Glycolic Acid 7% Exfoliating Toner",
    "name": "The Ordinary Glycolic Acid 7% Exfoliating Toner",
    "label": "LEAVE OUT",
    "image": "images/glycolic.png",
    "url": "https://theordinary.com/en-us/glycolic-acid-7-exfoliating-toner-100418.html",
    "detail": "You stopped this after your cheeks felt hot and tight, and your basics have felt comfortable again since. I\u2019d leave it out while we introduce azelaic acid. That experience doesn\u2019t mean every ingredient called an acid will behave the same way, but it does tell me we should avoid several new treatments at once.",
    "fact": "A toner with 7% glycolic acid, an alpha hydroxy acid used for exfoliation.",
    "price": 9,
    "size": "100 mL",
    "priceSource": "https://theordinary.com/en-us/glycolic-acid-7-exfoliating-toner-100418.html",
    "priceCheckedOn": "2026-10-20"
  },
  "makeup": {
    "brand": "Maybelline",
    "variant": "Fit Me Matte + Poreless",
    "name": "Maybelline Fit Me Matte + Poreless",
    "label": "YOUR USUAL MAKEUP",
    "image": "images/foundation.jpg",
    "url": "https://www.maybelline.com/face-makeup/foundation-makeup/fit-me-matte-poreless-foundation",
    "detail": "Your usual makeup appears after sunscreen in the morning routine. The reference image is not a match to your shade; that shade has not been recorded.",
    "fact": "A liquid foundation with a matte finish.",
    "imageNote": "Brand reference image \xB7 your shade is not recorded"
  },
  "hydro": {
    "brand": "Neutrogena",
    "variant": "Hydro Boost Hyaluronic Acid Water Cream Fragrance Free",
    "name": "Neutrogena Hydro Boost Hyaluronic Acid Water Cream Fragrance Free",
    "label": "OPTIONAL ALTERNATIVE",
    "size": "1.7 fl oz / 50 mL",
    "image": "assets/hydro.jpg",
    "url": "https://www.neutrogena.com/products/skincare/neutrogena-hydro-boost-water-cream-fragrance-free/6806486",
    "detail": "You can consider this Water Cream when your CeraVe runs out if you\u2019d like a different texture. I\u2019d make that a later choice, after the treatment trial, rather than buy another moisturizer now.",
    "fact": "Fragrance-free Water Cream. Choose this formulation rather than the fragranced Water Gel.",
    "price": 19.99,
    "priceSource": "https://www.target.com/p/-/A-88452179",
    "priceCheckedOn": "2026-10-20"
  },
  "aveeno": {
    "brand": "Aveeno",
    "variant": "Daily Moisturizing Facial Cleanser, Soothing Oat",
    "name": "Aveeno Daily Moisturizing Facial Cleanser, Soothing Oat",
    "label": "WHEN YOUR BOTTLE RUNS OUT",
    "size": "12 fl oz / 354 mL",
    "image": "../assets/aveeno-daily-moisturizing-facial-cleanser-12oz.jpg",
    "url": "https://www.aveeno.com/products/daily-moisturizing-facial-cleanser-soothing-oat",
    "detail": "Your CeraVe cleanser feels comfortable, so I wouldn\u2019t waste the bottle you have. Once it runs out, Aveeno Daily Moisturizing Facial Cleanser is the next option I\u2019d try. It\u2019s a fragrance-free foaming gel, giving you a different cleansing texture without adding another step. We\u2019ll judge it by whether it removes the day\u2019s remaining products and leaves your skin just as comfortable.",
    "fact": "Fragrance-free facial cleanser with soothing oat. Finish CeraVe first; this is a later cleanser option.",
    "price": 11.6,
    "priceSource": "https://www.walmart.com/ip/843259195",
    "priceCheckedOn": "2026-10-20"
  },
  "balm": {
    "brand": "CeraVe",
    "variant": "Makeup Removing Cleanser Balm",
    "name": "CeraVe Makeup Removing Cleanser Balm",
    "label": "OPTIONAL ALTERNATIVE",
    "image": "images/cerave-makeup-removing-cleanser-balm-official.jpg",
    "url": "https://www.cerave.com/skincare/cleansers/makeup-removing-cleanser-balm/",
    "detail": "If you\u2019d rather use your fingertips and rinse than use cotton pads, this is an optional alternative. There\u2019s no extra product to add to your evening routine.",
    "fact": "A rinse-off makeup-removing balm. Use in place of micellar water, then follow with your cleanser; avoid direct contact with eyes.",
    "price": 11.69,
    "size": "1.3 oz",
    "priceSource": "https://www.target.com/p/-/A-85920760",
    "priceCheckedOn": "2026-10-20"
  },
  "azelaic": {
    "brand": "The Ordinary",
    "variant": "Azelaic Acid Suspension 10%",
    "name": "The Ordinary Azelaic Acid Suspension 10%",
    "label": "START WITH THIS",
    "size": "30 mL",
    "price": 12.2,
    "priceSource": "https://theordinary.com/en-us/azelaic-acid-suspension-10-exfoliator-100407.html",
    "image": "images/the-ordinary-azelaic-acid-10-30ml-official.png",
    "url": "https://theordinary.com/en-us/azelaic-acid-suspension-10-exfoliator-100407.html",
    "detail": "The marks that linger after spots are your priority, so azelaic acid is the one new treatment I\u2019d try. We\u2019ll keep your comfortable basics and leave the glycolic toner out while you introduce it. The stronger clinical evidence is for 15\u201320% formulas, so I can\u2019t assume this 10% bottle will give the same results. We\u2019ll watch how your skin feels and whether the marks gradually change before deciding what comes next.",
    "fact": "Azelaic Acid Suspension 10% \xB7 30 mL. Follow the manufacturer\u2019s directions.",
    "evidenceURL": "https://link.springer.com/article/10.1007/s13555-024-01176-2",
    "how": [
      "Patch test first, following the manufacturer\u2019s directions. Don\u2019t use the product if the patch test causes redness, burning, itching, blistering or irritation.",
      "After cleansing, let your skin dry. Apply a small amount in a thin layer to intact skin, avoiding eyes, lips and broken skin. Follow with your moisturizer.",
      "Start with two nonconsecutive evenings in the first week. If your skin stays comfortable, try alternate evenings the next week. Build toward nightly use only while it stays comfortable; there\u2019s no need to rush. We\u2019re starting slowly to check comfort; this schedule isn\u2019t proven to work best.",
      "Keep glycolic toner out and don\u2019t introduce a retinoid or another exfoliant at the same time.",
      "If irritation develops, rinse off and stop. Seek advice if it persists. Get urgent help for swelling or breathing trouble."
    ],
    "imageNote": "Official US reference price \xB7 checked Oct 20, 2026",
    "priceCheckedOn": "2026-10-20"
  }
};
var sections = {
  "cleanser": {
    "title": "Cleanser",
    "blocks": [
      {
        "products": [
          "cleanser",
          "aveeno"
        ],
        "heading": "Why I chose this for you",
        "reason": "Your CeraVe cleanser is comfortable, so I\u2019d finish the bottle first. For your next bottle, I\u2019d try Aveeno Daily Moisturizing Facial Cleanser: $11.60 at Walmart for 12 fl oz, compared with $13.79 at Target for the same size. Both are fragrance-free. Aveeno uses a foaming oat-based formula instead of CeraVe\u2019s creamier wash, but the saving only matters if it leaves your skin just as comfortable.",
        "actions": [
          "Finish your current cleanser, and make this switch separately from starting the treatment.",
          "If Aveeno leaves your skin tight or irritated, the lower price isn\u2019t a reason to keep using it."
        ],
        "details": [
          "cleanser",
          "aveeno"
        ]
      },
      {
        "products": [
          "remover"
        ],
        "heading": "Why I\u2019m keeping Bioderma for you",
        "reason": "Bioderma is already taking your makeup off comfortably. I\u2019d keep it and use a well-soaked soft pad with a light touch before your cleanser.",
        "details": [
          "remover"
        ]
      },
      {
        "products": [
          "balm"
        ],
        "heading": "Optional alternative to Bioderma",
        "region": "Optional alternative to Bioderma",
        "reason": "If you\u2019d rather use your fingertips and rinse than use cotton pads, this is an optional alternative. There\u2019s no extra product to add to your evening routine.",
        "details": [
          "balm"
        ],
        "actions": [
          "Use it instead of Bioderma, then follow with your regular cleanser. You don\u2019t need both makeup removers.",
          "Look for easy removal without troublesome residue or irritation."
        ]
      }
    ]
  },
  "sunscreen": {
    "title": "Sunscreen",
    "blocks": [
      {
        "products": [
          "sunscreen"
        ],
        "heading": "Why I\u2019m keeping this for you",
        "reason": "Your sunscreen works well with your basic routine. I\u2019d keep it and focus on the serum layering that sometimes makes you use less of it. With the brown marks as our priority, I want sun protection to be the step you can apply properly, rather than the one you cut back to make makeup sit better.",
        "actions": [
          "Try the simpler morning routine without the two serums and notice how your usual makeup wears.",
          "Apply generously as directed before going outdoors and reapply at least every 2 hours outdoors. For swimming or sweating, choose a water-resistant sunscreen; this bottle isn\u2019t labeled for that use."
        ],
        "details": [
          "sunscreen"
        ]
      }
    ]
  },
  "treatments": {
    "title": "Treatments",
    "blocks": [
      {
        "products": [
          "azelaic"
        ],
        "heading": "Why I chose this for you",
        "reason": "The marks that linger after spots are your priority, so azelaic acid is the one new treatment I\u2019d try. We\u2019ll keep your comfortable basics and leave the glycolic toner out while you introduce it. The stronger clinical evidence is for 15\u201320% formulas, so I can\u2019t assume this 10% bottle will give the same results. We\u2019ll watch how your skin feels and whether the marks gradually change before deciding what comes next.",
        "actions": [
          "Introduce it gradually using the routine guide. Keep the glycolic toner and other new actives out during this trial.",
          "At our check-in, we\u2019ll review application, irritation and the marks together. If progress stalls, we\u2019ll reassess the plan rather than automatically increase the strength."
        ],
        "details": [
          "azelaic"
        ]
      },
      {
        "products": [
          "ha",
          "niacinamide"
        ],
        "heading": "Why I\u2019d pause these for now",
        "reason": "You\u2019ve been layering these on some mornings without a clear sense of what each adds. I\u2019d pause both while we simplify the routine. Hyaluronic acid and niacinamide can be used together; this is about seeing whether those extra product layers are making sunscreen and makeup harder to wear.",
        "actions": [
          "Your moisturizer already provides hydration, so pausing a separate hydrating serum doesn\u2019t mean leaving that need unmet.",
          "If the simpler routine wears better, we can decide whether either serum earns a place back, one at a time."
        ],
        "details": [
          "ha",
          "niacinamide"
        ]
      },
      {
        "products": [
          "glycolic"
        ],
        "heading": "Why I\u2019d leave this out",
        "reason": "You stopped this after your cheeks felt hot and tight, and your basics have felt comfortable again since. I\u2019d leave it out while we introduce azelaic acid. That experience doesn\u2019t mean every ingredient called an acid will behave the same way, but it does tell me we should avoid several new treatments at once.",
        "actions": [
          "Keep the glycolic toner out. If you develop burning, peeling or other irritation while trying azelaic acid, stop the azelaic acid and seek advice if it persists."
        ],
        "details": [
          "glycolic"
        ]
      }
    ]
  }
};

// src/maya-case.js
var copy = (key) => products[key].detail;
var source2 = (label, url2) => ({ label, url: url2 });
var usage2 = (periods, order, instructions, short = { morning: null, evening: null }) => ({ periods, order, short, instructions });
var guide2 = (id3, productId, title, instructions = [], sources = [], intro2 = "", careNote = null) => ({ id: id3, productId, title, intro: intro2, steps: instructions.map((body) => ({ title: null, body })), careNote, sources });
var extension = { moisturizer: "jpg", hydro: "jpg", cleanser: "jpg", aveeno: "jpg", remover: "jpg", balm: "jpg", sunscreen: "webp", azelaic: "png", ha: "png", niacinamide: "png", glycolic: "png", makeup: "jpg" };
var ids = { moisturizer: "cerave-pm", hydro: "neutrogena-hydro-boost-water-cream-6806486", cleanser: "cerave-hydrating-cleanser", aveeno: "aveeno-soothing-oat-cleanser", remover: "bioderma-sensibio-h2o", balm: "cerave-makeup-removing-balm", sunscreen: "lrp-anthelios-uv-control-spf50", azelaic: "ordinary-azelaic-10", ha: "ordinary-ha-b5", niacinamide: "ordinary-niacinamide-zinc", glycolic: "ordinary-glycolic-7", makeup: "maybelline-fit-me" };
var product2 = (key) => {
  const p = products[key];
  return { id: ids[key], name: p.name, brand: p.brand, variant: p.variant, sizeLabel: p.size || "", productUrl: p.url, imageUrl: "assets/" + key + "." + extension[key], reference: key === "makeup" ? p.fact + " " + p.detail : p.fact, displayPrice: typeof p.price === "number" ? { cents: Math.round(p.price * 100), currency: "USD", sourceUrl: p.priceSource || p.url, checkedOn: "2026-10-20", illustrative: true } : null, sourceLabel: (p.brand.startsWith("CeraVe") ? "CeraVe" : p.brand) + ": product & ingredients" };
};
var P = Object.fromEntries(Object.keys(ids).map((key) => [key, product2(key)]));
var reason = (title, body) => ({ title, body });
var formulaComparisons = { "moisturizer": [{ "label": "Niacinamide", "currentText": "Contains it", "proposedText": "Not in listed formula", "significance": "Your CeraVe contains niacinamide and has felt comfortable for months, so leaving it out isn\u2019t a goal here. I\u2019d test fewer serum layers first for the pilling you\u2019ve noticed.", "ingredientGuideKey": "niacinamide", "guideNote": null, "sources": [] }, { "label": "Ceramides", "currentText": "3 types\nNP \xB7 AP \xB7 EOP", "proposedText": "1 type\nNP", "significance": "Your CeraVe already keeps your skin comfortable. Fewer ceramide types in Hydro Boost aren\u2019t a reason to leave a moisturizer that works for you; comfort matters more than the count.", "ingredientGuideKey": "ceramides", "guideNote": null, "sources": [] }, { "label": "Urea", "currentText": "Not in listed formula", "proposedText": "Contains it", "significance": "Urea adds to the moisture-binding blend in this option. If you choose to try it later, I\u2019d look for comfortable cheeks through the day and good sunscreen and makeup wear.", "ingredientGuideKey": null, "guideNote": null, "sources": [] }], "cleanser": [{ "label": "Ceramides", "currentText": "3 types\nNP \xB7 AP \xB7 EOP", "proposedText": "Not in listed formula", "significance": "Your current cleanser is comfortable, so Aveeno having no ceramides listed isn\u2019t a reason to rush a switch. I\u2019d finish CeraVe and save Aveeno\u2019s different blend for the next bottle.", "ingredientGuideKey": "ceramides", "guideNote": null, "sources": [] }, { "label": "Coco-Glucoside", "currentText": "Not in listed formula", "proposedText": "Contains it", "significance": "I\u2019d keep this foaming cleanser change separate from starting azelaic acid. That gives you a clearer chance to notice how your skin feels with the new wash while the rest of your routine stays familiar.", "ingredientGuideKey": null, "guideNote": null, "sources": [] }, { "label": "Sodium Cocoyl Glutamate", "currentText": "Not in listed formula", "proposedText": "Contains it", "significance": "When you reach the next bottle, I\u2019d check how this different cleansing blend rinses away the day\u2019s remaining products. Easy rinsing without tightness or residue matters more than the lower price.", "ingredientGuideKey": null, "guideNote": null, "sources": [] }], "remover": [{ "label": "PEG-6 Caprylic/Capric Glycerides", "currentText": "Contains it", "proposedText": "Not in listed formula", "significance": "This is part of the micellar formula that already takes your makeup off comfortably with a pad. I\u2019d keep that familiar method unless you\u2019d prefer to remove it with your fingertips and rinse.", "ingredientGuideKey": null, "guideNote": null, "sources": [] }, { "label": "Ethylhexyl Palmitate", "currentText": "Not in listed formula", "proposedText": "Contains it", "significance": "The balm\u2019s oily blend gives you the fingertip-and-rinse option. If you choose it, I\u2019d check for easy removal and a clean rinse without troublesome residue, rather than assume it will remove your makeup better.", "ingredientGuideKey": null, "guideNote": null, "sources": [] }, { "label": "Ceramides", "currentText": "Not in listed formula", "proposedText": "3 types\nNP \xB7 AP \xB7 EOP", "significance": "I wouldn\u2019t buy the balm for ceramides when Bioderma already works comfortably for you. If you prefer the balm, it replaces Bioderma; your regular cleanser still follows.", "ingredientGuideKey": "ceramides", "guideNote": null, "sources": [] }] };
var card2 = (slot, kind, currentProduct, proposedProduct, heading, reasons, actions = [], more = {}) => ({ id: "maya-card-" + slot, slot, kind, recommendationId: null, title: slot === "makeup-removal" ? "Makeup removal" : slot === "serums" ? "Your two serums" : slot === "exfoliant" ? "Glycolic toner" : slot[0].toUpperCase() + slot.slice(1), subtitle: "", rationaleTitle: heading, reasons: reasons.map((r) => typeof r === "string" ? reason(heading, r) : r), actions, currentProduct, proposedProduct, usage: null, comparisons: [], factsTitle: "Product reference", facts: [], how: guide2("maya-guide-" + slot, (proposedProduct || currentProduct)?.id || null, "How to use it", []), sources: [], ...more });
var azelaicHow = products.azelaic.how;
var sunscreenUsage = usage2(["morning"], 5, ["Apply generously as directed, 15 minutes before sun exposure. Reapply at least every 2 hours outdoors. For swimming or sweating, choose a water-resistant sunscreen."], { morning: "Apply generously as directed before going outdoors. Reapply at least every 2 hours outdoors; use a water-resistant sunscreen for swimming or sweating.", evening: null });
var moisturizerUsage = usage2(["morning", "evening"], 4, ["Keep the moisturizer that feels comfortable, morning and evening."], { morning: "Keep your comfortable moisturizer beneath sunscreen.", evening: "Follow cleansing with your comfortable moisturizer." });
var cleanserUsage = usage2(["evening"], 2, ["Use your comfortable CeraVe cleanser in the evening. Finish this bottle before trying Aveeno."], { morning: null, evening: "Use CeraVe in the evening until this bottle is finished." });
var removerUsage = usage2(["evening"], 1, ["On makeup days, use one makeup remover before your cleanser. Use Bioderma with a well-soaked soft pad and a light touch. The balm is an optional alternative, not another step."], { morning: null, evening: "If wearing makeup: use Bioderma before your cleanser. Use one makeup remover." });
var azelaicUsage = usage2(["evening"], 3, azelaicHow, { morning: null, evening: "On azelaic nights: apply to dry skin after cleansing, then use your moisturizer. Follow the gradual introduction in your guide." });
var hydroHow = ["Apply evenly to face and neck after cleansing, following the product label. Use it in place of your current moisturizer.", "In the morning, follow with sunscreen. Make this later change separately, after the treatment is settled. You don\u2019t need to buy it now."];
var hydroUsage = usage2(["morning", "evening"], 4, hydroHow, { morning: "Hydro Boost in place of CeraVe; follow with sunscreen.", evening: "After cleansing, apply Hydro Boost in place of CeraVe." });
var balmHow = ["On makeup days, use the balm in place of Bioderma, not alongside it.", "Follow the product label and avoid direct contact with eyes. Rinse off, then follow with your cleanser."];
export function createMayaPresentation() {
  const baselineRoutine = [
    { id: "maya-water-rinse", kind: "instruction", slot: null, productId: null, product: null, title: "Your usual water rinse", usage: usage2(["morning"], 1, ["Keep your morning water rinse. More cleansing isn\u2019t the goal."], { morning: "Keep your morning water rinse.", evening: null }) },
    ...[["moisturizer", moisturizerUsage], ["cleanser", cleanserUsage], ["remover", removerUsage], ["sunscreen", sunscreenUsage], ["makeup", usage2(["morning"], 6, ["Makeup is optional."], { morning: "Your usual makeup, if you want to wear it. Brand reference image; your shade is not recorded.", evening: null })]].map(([key, u]) => ({ id: "maya-baseline-" + key, kind: "product", slot: key === "remover" ? "makeup-removal" : key, productId: P[key].id, product: P[key], title: P[key].name, usage: u }))
  ];
  const cards = [
    card2("moisturizer", "optional_alternative", P.moisturizer, P.hydro, "Why I\u2019m keeping this for you", [copy("moisturizer"), reason("Optional alternative", copy("hydro"))], [], { recommendationId: "maya-hydro-1", comparisons: structuredClone(formulaComparisons.moisturizer), usage: hydroUsage, decisionLabels: { current: "KEEP", proposed: "OPTIONAL ALTERNATIVE" }, how: guide2("maya-guide-moisturizer", P.hydro.id, "How to use Hydro Boost", hydroHow) }),
    card2("cleanser", "finish_then_replace", P.cleanser, P.aveeno, "Why I chose this for you", [copy("cleanser")], sections.cleanser.blocks[0].actions, { comparisons: structuredClone(formulaComparisons.cleanser), usage: cleanserUsage, decisionLabels: { current: "FINISH THIS BOTTLE", proposed: "NEXT BOTTLE" }, how: guide2("maya-guide-cleanser", P.aveeno.id, "How to make the later change", ["Finish CeraVe first, and keep the cleanser change separate from introducing azelaic acid.", "Once you try Aveeno, follow its label, rinse thoroughly and judge it by comfort and removal of the day\u2019s remaining products."]) }),
    card2("makeup-removal", "optional_alternative", P.remover, P.balm, "Why I\u2019m keeping Bioderma for you", [copy("remover"), reason("Optional alternative", copy("balm"))], sections.cleanser.blocks.find((block) => block.products.includes("balm")).actions, { recommendationId: "maya-balm-1", comparisons: structuredClone(formulaComparisons.remover), group: "cleanser", usage: usage2(["evening"], 1, balmHow, { morning: null, evening: "On makeup days, before your cleanser." }), decisionLabels: { current: "KEEP", proposed: "OPTIONAL ALTERNATIVE" }, how: guide2("maya-guide-remover", P.balm.id, "How to use the balm", balmHow) }),
    card2("sunscreen", "keep", P.sunscreen, null, "Why I\u2019m keeping this for you", [copy("sunscreen")], sections.sunscreen.blocks[0].actions, { usage: sunscreenUsage, how: guide2("maya-guide-sunscreen", P.sunscreen.id, "How to use it", sunscreenUsage.instructions) }),
    card2("treatments", "addition", null, P.azelaic, "Why I chose this for you", [copy("azelaic")], sections.treatments.blocks[0].actions, { recommendationId: "maya-azelaic-1", usage: azelaicUsage, factsTitle: "Evidence & limits", facts: [], sources: [source2("15% azelaic acid study", "https://link.springer.com/article/10.1007/s13555-024-01176-2"), source2("20% azelaic acid study", "https://pmc.ncbi.nlm.nih.gov/articles/PMC10199364/")], how: guide2("maya-guide-azelaic", P.azelaic.id, "How to introduce it", azelaicHow, [source2("The Ordinary directions", P.azelaic.productUrl)]) }),
    card2("serums", "pause", P.ha, P.niacinamide, "Why I\u2019d pause these for now", [copy("ha")], sections.treatments.blocks[1].actions, { group: "treatments", decisionLabels: { current: "PAUSE", proposed: "PAUSE" }, how: guide2("maya-guide-serums", P.ha.id, "What to do for now", ["Pause the separate hyaluronic acid and niacinamide serums while simplifying the morning layers.", "If the simpler routine wears better, decide whether either serum earns a place back, one at a time."]) }),
    card2("exfoliant", "leave_out", P.glycolic, null, "Why I\u2019d leave this out", [copy("glycolic")], sections.treatments.blocks[2].actions, { group: "treatments", how: guide2("maya-guide-glycolic", P.glycolic.id, "What to do for now", ["Keep the glycolic toner out while introducing azelaic acid. Don\u2019t introduce a retinoid or another exfoliant at the same time."]) })
  ];
  return { schemaVersion: 2, title: "Maya\u2019s plan", summary: intro, preparedBy: "Kanuj", preparedOn: "2026-10-20", sources: [], consultationSections: [{ "title": "What we\u2019re working on", "body": "The brown marks that linger after spots are the priority in this plan. We\u2019ll watch for gradual change in the marks while checking how your skin feels." }, { "title": "What is already working", "body": "Your CeraVe lotion has felt comfortable for months, your cleanser feels comfortable, and Bioderma takes your makeup off comfortably. I\u2019d keep those basics while introducing one treatment." }, { "title": "What we\u2019re simplifying", "body": "Pilling on some serum mornings has been getting in the way of sunscreen and makeup. I\u2019d pause the separate hyaluronic acid and niacinamide serums so we can see how the simpler routine wears." }, { "title": "The first proposed change", "body": "Azelaic acid 10% is the one new treatment I\u2019m proposing. When you begin, follow the gradual introduction in your guide and keep cleanser or moisturizer changes separate." }, { "title": "What we\u2019re leaving out", "body": "You stopped the glycolic toner after your cheeks felt hot and tight, and your basics have felt comfortable again since. I\u2019d leave the toner out while you introduce azelaic acid." }, { "title": "What we\u2019ll review together", "body": "If you\u2019ve started azelaic acid, we\u2019ll review how you\u2019ve used it, any irritation and whether the marks are changing. If you haven\u2019t, tell me what you\u2019ve noticed with your current routine. Either way, we\u2019ll check how sunscreen and makeup wear without the two extra serums before deciding what earns a place back." }], categoryCards: cards, baselineRoutine, routineGuides: [] };
}
var mayaIdentity = { clientId: "00000000-0000-4000-8000-00000000a002", displayName: "Maya", avatar: "M", capabilities: { profile: true } };

// src/main.js
if(new URLSearchParams(location.search).get('guided')==='1'){
 for(const name of ['tour.css']){const stylesheet=document.createElement('link');stylesheet.rel='stylesheet';stylesheet.href=new URL('../walkthrough/'+name,import.meta.url).href;document.head.append(stylesheet);}
 const {mountGuidedMaya}=await import('../walkthrough/maya.js');mountGuidedMaya(document.querySelector('#portal-root'),{presentation:createMayaPresentation()});
}else mountSyntheticCase(document.querySelector("#portal-root"), { identity: mayaIdentity, presentation: createMayaPresentation() });
