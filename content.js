/* =====================================================================
   GHOST DUSTER WEBSITE CONTENT
   Edit this file to change the website's photos, reviews and
   contact info. Prices, plans and hours live in config.js.

   Rules of thumb:
   - Keep the quotes "like this" and the comma after each item.
   - Put photo files in the "photos" folder next to this file, then
     write the file name, e.g. before: "photos/kitchen-before.jpg".
   - Any item with  sample: true  shows a yellow "Sample" tag and the
     site shows a "preview" banner until every sample is gone.
     Delete sample items (or set sample: false) before going live.
   ===================================================================== */

window.GD_CONTENT = {

  /* ---------- Business info ---------- */
  business: {
    name: "Ghost Duster",
    tagline: "Home and business cleaning that leaves no trace of dust.",   // GUESS: replace with your tagline
    serviceArea: "",                                                    // e.g. "Tucson, Marana and Oro Valley"
    phone: "(347) 598-3840",  // shown only as Call and Text buttons, never printed on the page
    manager: "Jen Ervin",     // cleaning manager, mentioned quietly in the footer
    email: "hello@ghostduster.com"   // goes to Jen's inbox in the owner dashboard
  },

  /* ---------- Gallery categories (order = order on the page) ----------
     id: short code used by photos below (no spaces)
     A category with no photos is hidden automatically.                  */
  categories: [
    { id: "general",   label: "General clean",     blurb: "Kitchen, bathrooms, floors and sanitized common areas." },
    { id: "deep",      label: "Deep clean",        blurb: "Everything in a general clean, plus every surface dusted top to bottom, blinds included." },
    { id: "move-out",  label: "Move-out",          blurb: "Empty-home cleans that help get the deposit back." },
    { id: "rental",    label: "Airbnb & rentals",  blurb: "Turnovers between guests and tenants." },
    { id: "corporate", label: "Corporate",         blurb: "Offices and commercial buildings, with optional steam sanitizing." },
    { id: "toughest",  label: "Toughest cleans",   blurb: "The jobs other people walked away from." }
  ],

  /* ---------- Before & after photos ----------
     category: one of the ids above
     before:   photo file, or leave "" if you only have an after photo
     after:    photo file
     title:    short caption.   details: optional one-liner.
     Leave before/after as "" to show a placeholder.                     */
  gallery: [
    { sample: true, category: "general",   title: "Kitchen reset, 1,000 sq ft home", details: "General clean", before: "", after: "" },
    { sample: true, category: "general",   title: "Bathroom refresh",               details: "General clean", before: "", after: "" },
    { sample: true, category: "deep",      title: "Living room, top to bottom",     details: "Deep clean · 1,000 sq ft home, blinds and baseboards", before: "", after: "" },
    { sample: true, category: "deep",      title: "Kitchen deep clean",             details: "Deep clean · cabinets, fronts and every surface", before: "", after: "" },
    { sample: true, category: "rental",    title: "Airbnb guest turnover",          details: "Ready for the next check-in", before: "", after: "" },
    { sample: true, category: "corporate", title: "Office suite, pristine finish",  details: "Corporate clean with steam sanitizing", before: "", after: "" },
    { sample: true, category: "move-out",  title: "Empty apartment move-out",       details: "Move-out clean", before: "", after: "" },
    { sample: true, category: "toughest",  title: "Neglected oven and stovetop",    details: "Toughest cleans", before: "", after: "" }
  ],

  /* ---------- Reviews ----------
     Only use real reviews from real clients, with their OK to post.
     name: first name + last initial is enough.  stars: 1 to 5.
     category: optional, one of the gallery ids, shows a tag.           */
  testimonials: [
    { sample: true, name: "Client name", place: "Neighborhood", stars: 5, category: "deep",
      text: "Sample review. Replace this with a real client's words, for example what the home looked like before and how it felt after." },
    { sample: true, name: "Client name", place: "Neighborhood", stars: 5, category: "rental",
      text: "Sample review from an Airbnb or rental owner. Turnover speed and guest ratings are great things to mention." },
    { sample: true, name: "Client name", place: "Business name", stars: 5, category: "corporate",
      text: "Sample review from a business client. Reliability and the steam sanitizing are good things to highlight." }
  ]
};
