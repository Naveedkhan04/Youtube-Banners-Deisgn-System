/**
 * Japanese casting and styling contract.
 *
 * The copy contract already forces native Japanese typography. This forces the
 * matching thing on the picture side: people are Japanese, and the world around
 * them reads as contemporary Japan. It is shared by every prompt builder
 * (full, layered artwork, plate background) so the three cannot drift apart.
 *
 * It is deliberately placed AFTER the user's art direction in each prompt and
 * marked as overriding, so an art direction that is silent about people — the
 * common case — still yields Japanese casting.
 *
 * The one carve-out is an uploaded `role: person` reference: that person's real
 * identity always wins. Forcing a likeness to a different ethnicity would be
 * both wrong and a broken promise to the user who supplied the photo.
 */
export const JAPANESE_CASTING_RULE: string[] = [
  'JAPANESE CASTING AND STYLING — MANDATORY, overrides the art direction above on this point only:',
  'Every person in this image must be Japanese, with natural, accurate contemporary Japanese features, hair and skin tones. This applies to the hero subject, any secondary figures, background people, hands, and any person reflected or partially visible.',
  'If the art direction above does not mention people at all but the composition calls for a person, cast a Japanese person. Never default to a Western/European subject.',
  'Do not substitute other East Asian casting: this is specifically Japanese, not generic "Asian", Chinese or Korean.',
  'Wardrobe, hair, grooming, make-up, props, signage, architecture, interiors, plants, food, packaging and set dressing must read as contemporary Japan and follow real Japanese design language — restrained, precise, well-made.',
  'Photograph real, believable Japanese people. No caricature, no costume-like or festival stereotype unless the art direction explicitly asks for it, no anime, manga, cel-shaded or illustrated faces unless the art direction explicitly asks for that style.',
  'EXCEPTION: if a user reference image is marked role=person, that person\'s real identity, face and skin tone always win over this casting rule. Never restyle a supplied face to match it.',
];
