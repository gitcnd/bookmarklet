// Bookmarklet to translate Japanese text on any web page to English in-place
// Uses Chrome's built-in Translator API (Chrome 133+, on-device, no network needed after model download)
// Click once to translate, click again to restore originals
// Version: 1.0.0

(async () => {
  const VERSION = "1.0.0";
  const TRANSLATED_MARKER_ATTRIBUTE = "data-ja-en-translated-page";
  const ORIGINAL_TEXT_ATTRIBUTE = "data-ja-en-original-text";
  const WRAPPER_SPAN_SELECTOR = "span[" + ORIGINAL_TEXT_ATTRIBUTE + "]";

  // --- Toast notification (auto-dismiss unless persistent) ---
  const page_translator_active_toasts = [];
  const show_translation_progress_toast = (message_text, is_persistent) => {
    // Reuse existing persistent toast if present
    const existing_persistent_toast = page_translator_active_toasts.find(t => t._is_persistent_toast && document.body.contains(t));
    if (existing_persistent_toast) {
      existing_persistent_toast.textContent = message_text;
      return existing_persistent_toast;
    }
    const toast_element = document.createElement("div");
    toast_element.textContent = message_text;
    toast_element.style.cssText = "position:fixed;bottom:20px;right:20px;background:#1a1a2e;color:#e0e0e0;padding:12px 20px;border-radius:8px;z-index:2147483647;font-family:system-ui,sans-serif;font-size:14px;max-width:400px;box-shadow:0 4px 12px rgba(0,0,0,0.3);pointer-events:none;transition:opacity 0.3s;";
    toast_element._is_persistent_toast = !!is_persistent;
    document.body.appendChild(toast_element);
    page_translator_active_toasts.push(toast_element);
    if (!is_persistent) {
      setTimeout(() => {
        toast_element.style.opacity = "0";
        setTimeout(() => toast_element.remove(), 400);
      }, 5000);
    }
    return toast_element;
  };

  // --- Undo mode: if page was already translated, restore originals ---
  if (document.body.hasAttribute(TRANSLATED_MARKER_ATTRIBUTE)) {
    const translated_wrapper_spans = document.querySelectorAll(WRAPPER_SPAN_SELECTOR);
    let restored_text_node_count = 0;
    translated_wrapper_spans.forEach(wrapper_span => {
      const original_text_content = wrapper_span.getAttribute(ORIGINAL_TEXT_ATTRIBUTE);
      const restored_text_node = document.createTextNode(original_text_content);
      wrapper_span.parentNode.replaceChild(restored_text_node, wrapper_span);
      restored_text_node_count++;
    });
    document.body.removeAttribute(TRANSLATED_MARKER_ATTRIBUTE);
    show_translation_progress_toast("Restored " + restored_text_node_count + " original Japanese text segments");
    return;
  }

  // --- Check API availability ---
  if (typeof Translator === "undefined") {
    show_translation_progress_toast("Chrome Translator API not available. Requires Chrome 133+ with on-device translation enabled. Visit chrome://flags/#translation-api to enable it.");
    return;
  }

  const translator_language_pair_options = { sourceLanguage: "ja", targetLanguage: "en" };
  let translator_api_availability_status;
  try {
    translator_api_availability_status = await Translator.availability(translator_language_pair_options);
  } catch (availability_check_error) {
    show_translation_progress_toast("Translator API error: " + availability_check_error.message);
    return;
  }

  if (translator_api_availability_status === "unavailable") {
    show_translation_progress_toast("Japanese-to-English translation is not available on this browser. Try enabling it at chrome://flags/#translation-api");
    return;
  }

  // --- Create translator (may trigger model download on first use) ---
  const progress_toast = show_translation_progress_toast(
    translator_api_availability_status === "downloadable"
      ? "Downloading Japanese-English translator model..."
      : "Initializing translator...",
    true
  );

  let ja_to_en_translator_instance;
  try {
    ja_to_en_translator_instance = await Translator.create({
      sourceLanguage: "ja",
      targetLanguage: "en",
      monitor(download_monitor) {
        download_monitor.addEventListener("downloadprogress", (progress_event) => {
          const download_percent = progress_event.total > 0
            ? Math.round((progress_event.loaded / progress_event.total) * 100)
            : 0;
          // Avoid percent-encoding hazard: keep "%" away from two hex digits in minified output
          progress_toast.textContent = "Downloading translator model: " + download_percent + " of 100";
        });
      }
    });
  } catch (translator_creation_error) {
    progress_toast.textContent = "Failed to create translator: " + translator_creation_error.message;
    setTimeout(() => { progress_toast.style.opacity = "0"; setTimeout(() => progress_toast.remove(), 400); }, 7000);
    return;
  }

  progress_toast.textContent = "Scanning page for Japanese text...";

  // --- Find all text nodes containing Japanese characters ---
  // Hiragana U+3040-309F, Katakana U+30A0-30FF, CJK Unified U+4E00-9FFF,
  // CJK punctuation U+3000-303F, fullwidth forms U+FF00-FFEF
  const japanese_character_detection_regex = /[\u3000-\u303F\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF\uFF00-\uFFEF]/;
  const tags_whose_text_content_should_not_be_translated = new Set([
    "SCRIPT", "STYLE", "TEXTAREA", "INPUT", "SELECT", "OPTION", "NOSCRIPT", "SVG", "MATH"
  ]);

  const japanese_text_nodes_to_translate = [];
  const dom_tree_walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(candidate_text_node) {
      const parent_element = candidate_text_node.parentElement;
      if (!parent_element) { return NodeFilter.FILTER_REJECT; }
      if (tags_whose_text_content_should_not_be_translated.has(parent_element.tagName)) { return NodeFilter.FILTER_REJECT; }
      // Skip if parent is contenteditable (user-editable text)
      if (parent_element.isContentEditable) { return NodeFilter.FILTER_REJECT; }
      // Skip if already inside a translation wrapper span
      if (parent_element.closest(WRAPPER_SPAN_SELECTOR)) { return NodeFilter.FILTER_REJECT; }
      const trimmed_text = candidate_text_node.textContent.trim();
      if (trimmed_text.length < 1) { return NodeFilter.FILTER_REJECT; }
      return japanese_character_detection_regex.test(trimmed_text)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT;
    }
  });
  while (dom_tree_walker.nextNode()) {
    japanese_text_nodes_to_translate.push(dom_tree_walker.currentNode);
  }

  if (japanese_text_nodes_to_translate.length === 0) {
    progress_toast.textContent = "No Japanese text found on this page";
    progress_toast._is_persistent_toast = false;
    setTimeout(() => { progress_toast.style.opacity = "0"; setTimeout(() => progress_toast.remove(), 400); }, 4000);
    return;
  }

  progress_toast.textContent = "Translating: 0 of " + japanese_text_nodes_to_translate.length + " segments...";

  // --- Translate each text node and wrap the result ---
  let successfully_translated_segment_count = 0;
  let translation_error_count = 0;
  // Process in small batches for responsiveness (yield to browser between batches)
  const translation_batch_size = 5;
  for (let batch_start_index = 0; batch_start_index < japanese_text_nodes_to_translate.length; batch_start_index += translation_batch_size) {
    const current_batch_end = Math.min(batch_start_index + translation_batch_size, japanese_text_nodes_to_translate.length);
    const translation_promises_for_this_batch = [];

    for (let node_index = batch_start_index; node_index < current_batch_end; node_index++) {
      const text_node_to_translate = japanese_text_nodes_to_translate[node_index];
      // Verify the node is still in the DOM (page may have mutated)
      if (!text_node_to_translate.parentNode) { continue; }

      const original_japanese_text = text_node_to_translate.textContent;

      translation_promises_for_this_batch.push(
        (async () => {
          try {
            const english_translation_result = await ja_to_en_translator_instance.translate(original_japanese_text);
            // Only replace if the text node is still in the DOM
            if (!text_node_to_translate.parentNode) { return; }
            // Create wrapper span to hold translation and preserve original for undo
            const translation_wrapper_span = document.createElement("span");
            translation_wrapper_span.setAttribute(ORIGINAL_TEXT_ATTRIBUTE, original_japanese_text);
            translation_wrapper_span.title = original_japanese_text;
            translation_wrapper_span.textContent = english_translation_result;
            // Subtle visual indicator that text has been translated
            translation_wrapper_span.style.cssText = "background:rgba(66,133,244,0.08);border-radius:2px;";
            text_node_to_translate.parentNode.replaceChild(translation_wrapper_span, text_node_to_translate);
            successfully_translated_segment_count++;
          } catch (single_translation_error) {
            translation_error_count++;
            console.log("[JA-EN Translator v" + VERSION + "] Error translating: " + single_translation_error.message);
          }
        })()
      );
    }

    await Promise.all(translation_promises_for_this_batch);

    // Update progress toast
    const total_processed_so_far = Math.min(current_batch_end, japanese_text_nodes_to_translate.length);
    progress_toast.textContent = "Translating: " + total_processed_so_far + " of " + japanese_text_nodes_to_translate.length + " segments...";

    // Yield to browser for rendering
    await new Promise(resolve => setTimeout(resolve, 0));
  }

  // Mark page as translated (enables undo on next click)
  document.body.setAttribute(TRANSLATED_MARKER_ATTRIBUTE, VERSION);

  // Final status toast
  let completion_message = "Translated " + successfully_translated_segment_count + " Japanese text segments to English";
  if (translation_error_count > 0) {
    completion_message += " (" + translation_error_count + " errors)";
  }
  completion_message += ". Click again to restore.";
  progress_toast.textContent = completion_message;
  progress_toast._is_persistent_toast = false;
  setTimeout(() => { progress_toast.style.opacity = "0"; setTimeout(() => progress_toast.remove(), 400); }, 7000);
})();
