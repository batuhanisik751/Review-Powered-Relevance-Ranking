# Grading rubric

The rubric the eval's grades in `eval/qrels/qrels.tsv` (labeler `auto`) were made with on 2026-12-15: all 1,847 pooled places of the 60 queries, graded automatically, one grade per (query, place), blind to which system found a place and at what rank (decision F.13 in docs/DECISIONS.md). Each grade was made from the same card the label tool shows (`engine eval label`): name, categories, address, attributes, a text snippet, and for location queries the distance to the searcher (near me) or to the OpenStreetMap place node of the named area. Grades made by hand with `make label` are recorded as labeler `owner`.

You grade how well ONE place answers ONE search, the way a person in the Boston area who typed that search would judge it, using only the card (name, categories, address, attributes, distance, text) plus ordinary general knowledge (for example, that Dunkin' sells coffee and donuts). Do not look anything up. You are never told which search system found a place or where it ranked; do not guess.

Grades:
- 3 perfect: exactly what was asked; every part of the search is met, with evidence on the card.
- 2 relevant: clearly meets the main need, but one part is unstated or only implied (e.g. the asked attribute is not shown but likely, or the place is a bit far for a location search).
- 1 a little: partly related (right kind of place but wrong cuisine/dish, or right cuisine but too far, or the main asked attribute is missing and not implied).
- 0 not relevant: wrong kind of place (not food/drink when food is asked, or unrelated cuisine with no link), or far outside the asked area.

Parts of a search:
- Cuisine / place type ("thai food", "irish pub", "bakery", "coffee shop"): the categories or name must show it for 3. A general restaurant with no sign of the cuisine: 0. A related type (a cafe for "bakery" with baked goods in its name/text): 1-2.
- Dish ("ramen", "lobster roll", "cannoli"): 3 if the name/text shows the dish or the place's specialty is that dish (a ramen shop for "ramen"); 2 if the place type normally serves it (a Japanese restaurant for "ramen", an Italian bakery/pastry shop for "cannoli", a seafood restaurant for "lobster roll"); 1 if it only possibly serves it; 0 if very unlikely.
- Attribute ("vegan", "gluten free", "wifi", "outdoor seating", "wheelchair accessible", "late night", "halal", "kid friendly", "dog friendly", "live music", "cheap", "buffet", "serves food"): when the attribute is the MAIN point of the search and nothing on the card shows or implies it, at most 1. When it is a secondary part and not shown, at most 2. A category that implies it counts (a vegan restaurant is vegan; a fast-food place is cheap; a food truck is often cheap).
- Vibe ("quiet", "romantic", "lively", "cozy", "fancy", "hole in the wall", "harbor view", "trendy"): cards rarely say this. Judge from the type, name and text: explicit evidence -> 3; a plausible fit -> 2; neutral -> 1; a clear mismatch (fast food for "fancy restaurant for an anniversary", a sports bar for "quiet cafe to read in") -> 0-1.
- Location ("in back bay", "near harvard square", "near me", "nearby", "downtown", "on the waterfront", "in cambridge"): use the distance line when it is there (it is measured to the searcher's position for "near me"/"nearby", or to the OpenStreetMap point of the named area). Caps: up to 1.0 km no cap; over 1.0 to 2.0 km at most 2; over 2.0 to 4.0 km at most 1; over 4.0 km 0. With no distance line ("on the waterfront", "in cambridge"), use the address: the right town/area or waterfront street -> no cap; clearly elsewhere -> at most 1, or 0 if far.
- AMENDMENT (applies to searches that name an area with "in", or name it as the place itself, e.g. "in east boston", "in back bay", "in jamaica plain", "in brighton", "in allston", "in the north end", "in chinatown", "in south boston", "downtown"): the distance line is measured to ONE map point of the area, and big areas (East Boston, Jamaica Plain, South Boston, Brighton) stretch several km. So when the address and the distance disagree, the address wins: an address clearly inside the named area (the area's name in the address, or a street you know is in it) -> no distance cap; an address clearly in a different neighborhood or town -> at most 1, and the distance caps still apply (so over 4 km away -> 0); an address that doesn't settle it -> keep the distance caps. "near X" searches ("near harvard square", "near fenway park") keep the plain distance caps.
- Several parts ("late night pizza near me", "date night italian in the north end with outdoor seating"): apply every cap that matters and take the lowest.
- A typo in a search ("resturant") means what it obviously means.
- Chains are fine. "good sushi" or "trendy" can't be checked for quality: grade on fit, don't punish for being a chain unless the search's vibe rules it out.
- The same real place can appear twice (two data sources). Grade each card on its own; they will usually get the same grade.
- Places that are clearly not open to the public as a place to eat or drink (an office, a caterer-only kitchen, an airport gate area for "romantic dinner") count as a mismatch.

Worked examples (search "coffee near me", searcher at Downtown Crossing):
- Flat Black Coffee, coffee_shop, 0.5 km -> 3
- Blank Street Coffee, coffee_shop, 1.2 km -> 2 (distance cap)
- Starbucks (campus dining), coffee_shop, 3.3 km -> 1 (distance cap)
- Dunkin', Logan Airport Terminal B, 3.6 km -> 1 (distance cap; airport)
