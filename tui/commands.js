"use strict";
const guarded = new Set([
  "send",
  "approve",
  "ban",
  "delete",
  "kick",
  "admin",
  "demote",
  "unban",
  "accept",
  "deny",
  "decline",
]);
function parse(input) {
  const trimmed = input.trimStart();
  const token = trimmed.split(/\s/, 1)[0];
  return { name: token.toLowerCase(), arg: trimmed.slice(token.length).trim() };
}
function matches(items, input) {
  const trimmed = input.trimStart();
  const { name } = parse(input);
  const query = trimmed.toLowerCase().trimEnd();
  const exact = items.find(
    (item) => item[3] && name === item[0] && trimmed.length > name.length,
  );
  if (exact) return [exact];
  const direct = items.filter(([name]) => name.startsWith(query));
  if (!query) return direct;
  const terms = query.split(/\s+/);
  const matches = direct.concat(
    items.filter(([name, text]) => {
      const label = name + " " + text.toLowerCase();
      return (
        !name.startsWith(query) && terms.every((term) => label.includes(term))
      );
    }),
  );
  if (matches.length || query.length < 2) return matches;
  // Keep exact prefixes and descriptions ahead of abbreviated commands.
  return items.filter(([name]) => {
    let pos = 0;
    for (const ch of name) if (ch === query[pos]) pos++;
    return pos === query.length;
  });
}
function needsConfirmation(selected, name) {
  return guarded.has(selected) && name !== selected;
}
module.exports = { parse, matches, needsConfirmation };
