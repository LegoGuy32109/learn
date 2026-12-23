// What the learner got wrong lately, in words. An agent that suggests the next lesson reads this instead
// of every lesson and its events.
import type { MissReply } from "../../shared/api/v1.d.ts";
import {
  answerInWords,
  beliefBehind,
  rightInWords,
} from "../../shared/learning/answer.js";
import type { QuestionAnswered } from "../../shared/learning/types.d.ts";
import type { Dependencies } from "../dependencies.ts";

export const MAX_MISSES = 50;
/** How many answers are looked through for them. A lesson takes about 10. */
const LOOKED_THROUGH = 2000;

/** The wrong answers received since a time, the last one first. Those in deleted lessons are left out. */
export async function misses(
  { lessons, progress }: Pick<Dependencies, "lessons" | "progress">,
  accountId: string,
  since: number,
): Promise<MissReply[]> {
  const stored = await progress.answers(accountId, since, LOOKED_THROUGH);
  // Validated as this type when it was stored.
  const answers = stored.map(
    ({ event }) => event as unknown as QuestionAnswered,
  );
  const right = new Set<string>();
  const wrong: Array<{ event: QuestionAnswered; laterCorrect: boolean }> = [];
  for (const event of answers) {
    if (event.correct) right.add(event.conceptId);
    else wrong.push({ event, laterCorrect: right.has(event.conceptId) });
  }
  if (!wrong.length) return [];
  const [contents, deleted] = await Promise.all([
    lessons.contents(accountId, [
      ...new Set(wrong.map(({ event }) => event.lessonRevisionId)),
    ]),
    lessons.deletedLessons(accountId),
  ]);
  const gone = new Set(deleted.map(({ lessonId }) => lessonId));
  // The revision that was answered, because a later one may ask something else.
  const answered = new Map(
    contents
      .filter(({ lessonId }) => !gone.has(lessonId))
      .map((revision) => [revision.revisionId, revision]),
  );
  return wrong
    .flatMap(({ event, laterCorrect }): MissReply | [] => {
      const revision = answered.get(event.lessonRevisionId);
      const lesson = revision?.content;
      const question = lesson?.questions.find(
        ({ id }) => id === event.questionId,
      );
      if (!lesson || !question) return [];
      return {
        answerId: event.id,
        lessonId: revision.lessonId,
        lesson: lesson.title,
        concept:
          lesson.concepts.find(({ id }) => id === event.conceptId)?.title ?? "",
        questionId: question.id,
        stem: question.stem,
        answered:
          event.answer === null
            ? null
            : answerInWords(lesson, question, event.answer),
        right: rightInWords(lesson, question),
        belief: beliefBehind(lesson, question, event.answer)?.statement ?? null,
        answeredAt: event.occurredAt,
        laterCorrect,
      };
    })
    .slice(0, MAX_MISSES);
}
