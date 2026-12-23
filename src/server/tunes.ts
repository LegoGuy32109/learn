// The notes of a Sound, read with the library that draws them in the browser. It needs no page here.
import abcjs from "abcjs";
import type { ReadNotes } from "../shared/authoring/resolver.js";
import { type AbcReader, readTune } from "../shared/lessons/tune.js";

// The library's own types leave out what this uses. tests/shared/tune_test.ts reads real tunes.
const reader = abcjs as unknown as AbcReader;

export const readNotes: ReadNotes = (abc) => readTune(reader, abc);
