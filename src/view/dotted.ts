import { Array } from 'effect'
import { Html, HtmlBuilder } from 'foldkit/html'

/** The separator between the parts of a line such as "Wrens · 3 songs". */
export const DOT = ' · '

/** Text an artist or a fan wrote, as its own island of direction. A name
 *  written right to left otherwise takes the punctuation, number or date
 *  beside it along: "שלום · 3 songs" would read "3 · שלום songs". */
export const isolated = <Message>(
  text: string,
  h: HtmlBuilder<Message>,
): Html => h.bdi([], [text])

/** The parts of a line, each its own island, with dots between them. */
export const dottedParts = <Message>(
  parts: ReadonlyArray<string>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html | string> => {
  const islands: ReadonlyArray<Html | string> = Array.map(parts, part =>
    isolated(part, h),
  )
  return Array.intersperse(islands, DOT)
}

/** A line already joined with dots, drawn as `dottedParts`. */
export const dotted = <Message>(
  line: string,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html | string> => dottedParts(line.split(DOT), h)
