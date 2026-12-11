// A page suffix belongs to every preceding member of the list, e.g. [#7, #8, 3쪽].
// A comma introduces another post only when followed by '#'; "3쪽" is a page.
const referenceOrUrl = /https?:\/\/[^\s<>]+|(?<![\p{L}\p{M}\p{N}_/#&])(?<list>#[1-9]\d*(?![\p{L}\p{M}\p{N}_])(?:[ \t]*(?:,[ \t]*#|[–—~·・-][ \t]*#?)[1-9]\d*(?![\p{L}\p{M}\p{N}_]))*)(?:[ \t]*[,·(]?[ \t]*(?:p\.?[ \t]*(?<english>\d+)(?![\p{L}\p{N}_])|(?<korean>\d+)[ \t]*쪽))?/giu
const colorContext = /(?:\b(?:color|background(?:-color)?|border(?:-color)?|fill|stroke)\s*[:=]?\s*|색상\s*)$/iu

export function* postReferences(text: string) {
  for (const match of text.matchAll(referenceOrUrl)) {
    const list = match.groups?.list
    if (!list || (/^#\d{3,4}$/u.test(list) && colorContext.test(text.slice(0, match.index)))) continue
    const page = match.groups?.english ?? match.groups?.korean
    for (const member of list.matchAll(/#?(\d+)/gu)) {
      yield { seq: Number(member[1]), page: page === undefined ? null : Number(page),
        start: match.index + member.index, label: member[0] }
    }
  }
}
