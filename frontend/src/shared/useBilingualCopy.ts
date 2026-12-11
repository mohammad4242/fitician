const persianCopy = (persian: string, _english: string) => persian;
const englishCopy = (_persian: string, english: string) => english;

export function bilingualCopy(english: boolean) {
  return english ? englishCopy : persianCopy;
}
