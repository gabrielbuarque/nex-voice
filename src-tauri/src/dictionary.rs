use crate::store::DictionaryEntry;
use regex::{Captures, RegexBuilder};

/// Applies rules once to the original text, preferring the longest matching phrase.
pub fn apply(text: &str, entries: &[DictionaryEntry]) -> String {
    let mut rules: Vec<_> = entries.iter().filter(|e| !e.from.trim().is_empty() && !e.to.trim().is_empty()).collect();
    rules.sort_by_key(|e| std::cmp::Reverse(e.from.chars().count()));
    if rules.is_empty() { return text.to_string(); }
    let patterns: Vec<_> = rules.iter().map(|entry| {
        let from = entry.from.trim();
        let start = if from.chars().next().is_some_and(|c| c.is_alphanumeric() || c == '_') { r"\b" } else { "" };
        let end = if from.chars().last().is_some_and(|c| c.is_alphanumeric() || c == '_') { r"\b" } else { "" };
        format!("({start}{}{end})", regex::escape(from))
    }).collect();
    let Ok(regex) = RegexBuilder::new(&patterns.join("|")).case_insensitive(true).build() else { return text.to_string(); };
    regex.replace_all(text, |caps: &Captures<'_>| {
        rules.iter().enumerate().find_map(|(i, e)| caps.get(i + 1).map(|_| e.to.as_str())).unwrap_or("").to_string()
    }).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn rule(from: &str, to: &str) -> DictionaryEntry { DictionaryEntry { from: from.into(), to: to.into() } }
    #[test]
    fn corrects_whole_words_without_cascading() {
        let rules = vec![rule("next", "Nex"), rule("Nex", "Outro")];
        assert_eq!(apply("NEXT, next e Nextcloud.", &rules), "Nex, Nex e Nextcloud.");
    }
    #[test]
    fn prefers_longest_phrase_and_handles_unicode_and_literal_replacement() {
        let rules = vec![rule("são", "x"), rule("São Paulo", "$cidade"), rule("ação", "ação certa")];
        assert_eq!(apply("SÃO PAULO, ação e reação", &rules), "$cidade, ação certa e reação");
    }
}
