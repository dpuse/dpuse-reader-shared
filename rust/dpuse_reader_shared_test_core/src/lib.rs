//! A small Rust core for the tests of the TypeScript wrapper in `src/rust.ts`. The wrapper is tested against the
//! crate's own batches, auditor and converter, compiled to WebAssembly, so a change to either side that the other
//! does not follow fails a test here. Only the record parser is a stand-in, because a real one belongs to a tool.
//!
//! The record parser splits lines at `\n`, with or without a `\r` before it, and values at the delimiter. A value
//! wrapped in quotes is quoted. It reads no escaped quotes, no line endings inside quotes and no byte order mark. A
//! value with a quote anywhere else is malformed, so its record is left out and reported, which gives the wrapper an
//! issue to hand on.

use dpuse_reader_shared::{RecordAuditor, RecordBatch, RecordConverter, RecordCounts, RecordIssue, RecordSource, serialize_issues};
use wasm_bindgen::prelude::*;

const QUOTE: char = '"';
const REPLACEMENT_CHARACTER: char = '\u{FFFD}';

#[wasm_bindgen]
pub struct RecordParser {
    delimiter: char,
    pending_bytes: Vec<u8>, // The line being read, which can span chunks.
    counts: RecordCounts,
    first_record_value_count: Option<u32>,
    issues: Vec<RecordIssue>,
}

#[wasm_bindgen]
impl RecordParser {
    #[wasm_bindgen(constructor)]
    pub fn new(delimiter: u8) -> RecordParser {
        RecordParser { delimiter: char::from(delimiter), pending_bytes: Vec::new(), counts: RecordCounts::default(), first_record_value_count: None, issues: Vec::new() }
    }

    #[wasm_bindgen(js_name = pushChunk)]
    pub fn push_chunk(&mut self, chunk: &[u8]) -> RecordBatch {
        self.counts.byte_count += chunk.len() as f64;
        self.pending_bytes.extend_from_slice(chunk);
        let mut batch = construct_batch();
        while let Some(line_end) = self.pending_bytes.iter().position(|byte| *byte == b'\n') {
            let line_bytes: Vec<u8> = self.pending_bytes.drain(..=line_end).collect();
            self.read_line(&line_bytes[..line_end], &mut batch);
        }
        batch
    }

    /// A last line with no line ending is read when the text is the whole item, and left out of a preview cut short,
    /// which may have stopped part way through it.
    pub fn finish(&mut self, is_complete: bool) -> RecordBatch {
        let mut batch = construct_batch();
        let line_bytes = core::mem::take(&mut self.pending_bytes);
        if is_complete && !line_bytes.is_empty() {
            self.read_line(&line_bytes, &mut batch);
        }
        batch
    }

    #[wasm_bindgen(getter, js_name = byteCount)]
    pub fn byte_count(&self) -> f64 {
        self.counts.byte_count
    }

    #[wasm_bindgen(getter, js_name = commentLineCount)]
    pub fn comment_line_count(&self) -> u32 {
        self.counts.comment_line_count
    }

    #[wasm_bindgen(getter, js_name = emptyLineCount)]
    pub fn empty_line_count(&self) -> u32 {
        self.counts.empty_line_count
    }

    #[wasm_bindgen(getter, js_name = issueCount)]
    pub fn issue_count(&self) -> u32 {
        self.counts.issue_count
    }

    #[wasm_bindgen(getter, js_name = lineCount)]
    pub fn line_count(&self) -> u32 {
        self.counts.line_count
    }

    #[wasm_bindgen(getter, js_name = nonUniformRecordCount)]
    pub fn non_uniform_record_count(&self) -> u32 {
        self.counts.non_uniform_record_count
    }

    #[wasm_bindgen(getter, js_name = recordCount)]
    pub fn record_count(&self) -> u32 {
        self.counts.record_count
    }

    #[wasm_bindgen(getter, js_name = replacementCharacterCount)]
    pub fn replacement_character_count(&self) -> u32 {
        self.counts.replacement_character_count
    }

    #[wasm_bindgen(js_name = takeIssues)]
    pub fn take_issues(&mut self) -> Result<JsValue, JsValue> {
        serialize_issues(core::mem::take(&mut self.issues))
    }
}

impl RecordParser {
    fn read_line(&mut self, line_bytes: &[u8], batch: &mut RecordBatch) {
        self.counts.line_count += 1;
        let line = String::from_utf8_lossy(line_bytes.strip_suffix(b"\r").unwrap_or(line_bytes));
        if line.is_empty() {
            self.counts.empty_line_count += 1;
            return;
        }
        let values: Vec<&str> = line.split(self.delimiter).collect();
        for (value_index, value) in values.iter().enumerate() {
            let unquoted_value = strip_quotes(value).unwrap_or(value);
            if unquoted_value.contains(QUOTE) {
                self.counts.issue_count += 1;
                self.issues.push(RecordIssue {
                    id: "INVALID_OPENING_QUOTE",
                    line_number: self.counts.line_count,
                    end_line_number: None,
                    field_number: value_index as u32 + 1,
                    value: Some((*value).to_string()),
                });
                return;
            }
        }
        for value in &values {
            let quoted_value = strip_quotes(value);
            batch.text.push_str(quoted_value.unwrap_or(value));
            batch.value_ends.push(batch.text.len() as u32);
            batch.value_quoted.push(u8::from(quoted_value.is_some()));
        }
        let value_count = values.len() as u32;
        batch.record_value_counts.push(value_count);
        self.counts.record_count += 1;
        self.counts.replacement_character_count += line.matches(REPLACEMENT_CHARACTER).count() as u32;
        if *self.first_record_value_count.get_or_insert(value_count) != value_count {
            self.counts.non_uniform_record_count += 1;
        }
    }
}

// The auditor and the converter read through this, as they do through a tool's record parser.
impl RecordSource for RecordParser {
    fn push_chunk(&mut self, chunk: &[u8]) -> RecordBatch {
        RecordParser::push_chunk(self, chunk)
    }

    fn finish(&mut self, is_complete: bool) -> RecordBatch {
        RecordParser::finish(self, is_complete)
    }

    fn counts(&self) -> RecordCounts {
        self.counts
    }

    fn take_issues(&mut self) -> Vec<RecordIssue> {
        core::mem::take(&mut self.issues)
    }
}

#[wasm_bindgen(js_name = createRecordAuditor)]
pub fn create_record_auditor(delimiter: u8, holds_leading_record: bool) -> RecordAuditor {
    RecordAuditor::new(Box::new(RecordParser::new(delimiter)), holds_leading_record)
}

#[wasm_bindgen(js_name = createRecordConverter)]
pub fn create_record_converter(delimiter: u8, skips_leading_record: bool, kinds: &[u16], source_indexes: &[u32], records_per_batch: u32) -> RecordConverter {
    RecordConverter::new(Box::new(RecordParser::new(delimiter)), skips_leading_record, kinds, source_indexes, records_per_batch)
}

fn construct_batch() -> RecordBatch {
    RecordBatch { text: String::new(), value_ends: Vec::new(), value_quoted: Vec::new(), record_value_counts: Vec::new() }
}

// The value between its quotes, or None for a value that is not wrapped in them.
fn strip_quotes(value: &str) -> Option<&str> {
    if value.len() < 2 {
        return None;
    }
    value.strip_prefix(QUOTE)?.strip_suffix(QUOTE)
}
