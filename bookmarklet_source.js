// Bookmarklet to export AI chat conversations to Markdown
// Supports: ChatGPT, ChatGPT Dots, Perplexity, DeepSeek, OpenRouter, Claude, Gemini, Google AI Studio, X.com, Grok, Microsoft Copilot, M365 Copilot, WhatsApp, Z.ai, Qwen, Teams, Slack Threads, Discord, YouTube Transcripts
// Version: 3.13.0

(() => {
  const VERSION = "3.13.0";
  console.log(`[Bookmarklet v${VERSION}] Starting extraction...`);
  
  const hostname = window.location.hostname;
  const url = window.location.href;
  let conversationMarkdown = "";
  let filename = "";
  let siteName = "";
  
  console.log(`[Bookmarklet v${VERSION}] Hostname: ${hostname}`);

  if (hostname.includes("chatgpt.com")) {
    siteName = "ChatGPT";

    // ── ChatGPT "Dots" interface (Dec 2026+) ──────────────────────────────────
    // Dots are persistent DM threads with named AI agents.  URL: /dots/{id}.
    // The DOM uses .message-row / .message-bubble classes (not data-turn-key).
    // CSS content-visibility:auto hides off-screen message content from
    // innerText, so we temporarily override it to read the full thread.
    // User messages have the "self" class on their .message-row; assistant
    // messages do not.  File and link cards live in [data-dot-file-card] and
    // [data-dot-request-card] elements inside the row.
    if (window.location.pathname.startsWith("/dots/")) {
      siteName = "ChatGPT Dots";
      console.log(`[Bookmarklet v${VERSION}] Detected ChatGPT Dots interface`);

      const dots_visibility_override_style_element = document.createElement("style");
      dots_visibility_override_style_element.textContent =
        ".message-row, .message-surface, .message-bubble, .message-text, " +
        ".message-body, .message-content, .message-meta " +
        "{ content-visibility: visible !important; }";
      document.head.appendChild(dots_visibility_override_style_element);

      try {
        const dots_dot_name_from_page_title = document.title || "Dot";
        const dots_all_message_row_elements_in_thread_order = document.querySelectorAll(".message-row");
        console.log(`[Bookmarklet v${VERSION}] Dots: found ${dots_all_message_row_elements_in_thread_order.length} message rows`);

        dots_all_message_row_elements_in_thread_order.forEach((dots_single_row_element) => {
          const dots_message_is_from_user = dots_single_row_element.classList.contains("self");

          // Text content from the markdown-rendered message bubble
          const dots_markdown_div_element = dots_single_row_element.querySelector("[data-markdown-text-style]");
          const dots_message_text = dots_markdown_div_element ? dots_markdown_div_element.innerText.trim() : "";

          // Timestamp: prefer the ISO datetime from the nearest <time> element
          const dots_time_element_in_row = dots_single_row_element.querySelector("time[datetime]");
          const dots_message_iso_timestamp = dots_time_element_in_row
            ? dots_time_element_in_row.getAttribute("datetime") : "";

          // File and link cards attached to this message
          let dots_card_annotations_text = "";
          const dots_file_card_elements = dots_single_row_element.querySelectorAll("[data-dot-file-card]");
          if (dots_file_card_elements.length > 0) {
            const dots_file_names = Array.from(dots_file_card_elements)
              .map(el => (el.textContent || "").trim()).filter(t => t.length > 0);
            if (dots_file_names.length > 0) {
              dots_card_annotations_text += "\n\n**Attached:** " + dots_file_names.join(", ");
            }
          }
          const dots_request_card_elements = dots_single_row_element.querySelectorAll(
            "[data-dot-request-card]:not([data-dot-file-card])"
          );
          if (dots_request_card_elements.length > 0) {
            const dots_link_texts = Array.from(dots_request_card_elements)
              .map(el => (el.textContent || "").trim()).filter(t => t.length > 0);
            if (dots_link_texts.length > 0) {
              dots_card_annotations_text += "\n\n**Link:** " + dots_link_texts.join(", ");
            }
          }

          if (!dots_message_text && !dots_card_annotations_text) { return; }

          const dots_role_header = dots_message_is_from_user
            ? "### User"
            : "### " + dots_dot_name_from_page_title;

          if (dots_message_iso_timestamp) {
            conversationMarkdown += `---\n${dots_role_header}\n*${dots_message_iso_timestamp}*\n\n${dots_message_text}${dots_card_annotations_text}\n\n`;
          } else {
            conversationMarkdown += `---\n${dots_role_header}\n\n${dots_message_text}${dots_card_annotations_text}\n\n`;
          }

          if (dots_message_is_from_user && !filename) {
            filename = dots_message_text.substring(0, 60);
          }
        });
      } finally {
        dots_visibility_override_style_element.remove();
      }

      filename = (filename || document.title)
        .replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "")
        .slice(0, 60) || "chatgpt_dot";
      console.log(`[Bookmarklet v${VERSION}] Dots: extracted ${conversationMarkdown.length} chars from "${document.title}"`);
    }

    // ── Regular ChatGPT conversation (/c/ path) ──────────────────────────────
    // Four extraction strategies, tried in order:
    //   1. Backend API (full conversation from server, handles any length; retried when ChatGPT answers HTTP 429 or 5xx)
    //   2. React fiber tree (client-side state, no network; needs [data-message-id] elements, which the Nov 2026 page no longer has)
    //   3. Modern DOM (the data-turn-key page layout): scrolls to load every turn, then reads each turn while it is on screen
    //   4. Legacy DOM scraping (div[data-message-author-role]; visible messages only, last resort)
    // Why the order: checked Nov 2026, ChatGPT rate-limits (HTTP 429) the endpoints the page itself uses to load a
    // conversation, and the page then shows "Could not load this ChatGPT conversation" with no turns in the DOM; the
    // separate endpoint used by strategy 1 usually still answered when the page's own endpoints were refused, so the
    // API goes first.  It is rate limited too, though: HTTP 429 with Retry-After of 4 s, 6 s and 14 s was observed in
    // Nov 2026, which is why strategy 1 waits and retries (up to 5 attempts) instead of giving up on the first 429.
    const chatgpt_conversation_id_from_url = window.location.pathname.match(/\/c\/([a-f0-9-]+)/)?.[1];
    if (chatgpt_conversation_id_from_url || document.querySelector("[data-turn-key]")) {
      (async () => {
        let chatgpt_extraction_method_that_succeeded = "";
        // Set by the modern-DOM strategy when ChatGPT would not hand over the older part of the conversation.  The
        // export is then still written, but it is marked INCOMPLETE inside the file and in an alert.
        let chatgpt_older_turns_could_not_all_be_loaded_reason = "";
        // Conversation title as the server stores it (set by strategy 1).  Preferred for the file name: observed Nov 2026,
        // when ChatGPT rate-limits the page, document.title is just "New chat", so every export would get the same name.
        let chatgpt_conversation_title_from_api_or_empty = "";
        // Why strategy 1 (the backend API) failed, if it did; shown in the final alert when every strategy fails.
        let chatgpt_api_strategy_failure_message_or_empty = "";

        // Small progress box in the corner of the page: the DOM strategies can take a minute or more on a long chat and
        // rate-limit waits would otherwise look like a frozen page.  Removed again before the download starts.
        let chatgpt_progress_overlay_element_or_null = null;
        const chatgpt_show_progress_message_in_overlay = (chatgpt_progress_message_text) => {
          if (!chatgpt_progress_overlay_element_or_null) {
            chatgpt_progress_overlay_element_or_null = document.createElement("div");
            chatgpt_progress_overlay_element_or_null.style.cssText = "position:fixed;top:12px;right:12px;z-index:2147483647;background:#202123;color:#fff;padding:8px 12px;border-radius:8px;font:13px/1.3 sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.4);max-width:320px;";
            document.body.appendChild(chatgpt_progress_overlay_element_or_null);
          }
          chatgpt_progress_overlay_element_or_null.textContent = "Chat export: " + chatgpt_progress_message_text;
        };
        const chatgpt_remove_progress_overlay = () => {
          if (chatgpt_progress_overlay_element_or_null) {
            chatgpt_progress_overlay_element_or_null.remove();
            chatgpt_progress_overlay_element_or_null = null;
          }
        };
        const chatgpt_sleep_for_milliseconds = (chatgpt_milliseconds_to_sleep) => new Promise((resolve) => { setTimeout(resolve, chatgpt_milliseconds_to_sleep); });

        // fetch() that tries again when ChatGPT answers HTTP 429 (rate limit) or a 5xx server error, or when the network
        // call itself fails.  Waits for the Retry-After header when the server sends one, otherwise 2, 4, 8 and 16
        // seconds (at most 30 seconds per wait), and says so in the progress box.  Gives up after 5 attempts: returns the
        // last Response even when it is still an error (so the caller can report the status), or rethrows the network
        // error if the last attempt failed that way.  Other errors (401, 403, 404 ...) are returned at once.
        const chatgpt_fetch_retrying_on_rate_limit_and_server_errors = async (chatgpt_request_url, chatgpt_request_options, chatgpt_request_description) => {
          const chatgpt_maximum_attempt_count = 5;
          for (let chatgpt_attempt_number = 1; ; chatgpt_attempt_number++) {
            let chatgpt_failure_description = "";
            let chatgpt_server_requested_delay_in_milliseconds = 0;
            try {
              const chatgpt_response = await fetch(chatgpt_request_url, chatgpt_request_options);
              if ((chatgpt_response.status !== 429 && chatgpt_response.status < 500) || chatgpt_attempt_number >= chatgpt_maximum_attempt_count) { return chatgpt_response; }
              chatgpt_failure_description = "HTTP " + chatgpt_response.status;
              const chatgpt_retry_after_header_in_seconds = parseInt(chatgpt_response.headers.get("Retry-After"), 10);
              if (chatgpt_retry_after_header_in_seconds > 0) {
                chatgpt_server_requested_delay_in_milliseconds = chatgpt_retry_after_header_in_seconds * 1000;
                chatgpt_failure_description += ", Retry-After " + chatgpt_retry_after_header_in_seconds + " s";
              }
            } catch (chatgpt_network_error) {
              if (chatgpt_attempt_number >= chatgpt_maximum_attempt_count) { throw chatgpt_network_error; }
              chatgpt_failure_description = "network error";
            }
            const chatgpt_milliseconds_to_wait_before_next_attempt = Math.min(30000, Math.max(chatgpt_server_requested_delay_in_milliseconds, 2000 * Math.pow(2, chatgpt_attempt_number - 1)));
            console.log(`[Bookmarklet v${VERSION}] ChatGPT: ${chatgpt_request_description} request failed (${chatgpt_failure_description}), attempt ${chatgpt_attempt_number} of ${chatgpt_maximum_attempt_count}; waiting ${Math.round(chatgpt_milliseconds_to_wait_before_next_attempt / 1000)} s`);
            chatgpt_show_progress_message_in_overlay("ChatGPT is limiting requests (" + chatgpt_failure_description + "); waiting " + Math.round(chatgpt_milliseconds_to_wait_before_next_attempt / 1000) + " s, then trying again (attempt " + (chatgpt_attempt_number + 1) + " of " + chatgpt_maximum_attempt_count + ")...");
            await chatgpt_sleep_for_milliseconds(chatgpt_milliseconds_to_wait_before_next_attempt);
          }
        };

        // Strategy 1: Backend API -- fetches the full conversation tree from the server,
        // including messages the lazy-loading UI never rendered.
        try {
          // Temporary chats have no /c/<id> in the address and are not stored on the server: no API for them.
          if (!chatgpt_conversation_id_from_url) { throw new Error("No conversation id in the address (temporary chat?)"); }
          const chatgpt_session_response = await chatgpt_fetch_retrying_on_rate_limit_and_server_errors("/api/auth/session", { credentials: "include" }, "session");
          if (!chatgpt_session_response.ok) { throw new Error("Session fetch returned " + chatgpt_session_response.status); }
          const chatgpt_session_data = await chatgpt_session_response.json();
          if (!chatgpt_session_data.accessToken) { throw new Error("No accessToken in session"); }

          const chatgpt_api_conversation_response = await chatgpt_fetch_retrying_on_rate_limit_and_server_errors(
            "/backend-api/conversation/" + chatgpt_conversation_id_from_url,
            { credentials: "include", headers: { "Authorization": "Bearer " + chatgpt_session_data.accessToken } },
            "conversation"
          );
          if (!chatgpt_api_conversation_response.ok) { throw new Error("Conversation API returned " + chatgpt_api_conversation_response.status); }
          const chatgpt_api_conversation_data = await chatgpt_api_conversation_response.json();
          if (typeof chatgpt_api_conversation_data.title === "string") { chatgpt_conversation_title_from_api_or_empty = chatgpt_api_conversation_data.title; }

          const chatgpt_api_node_mapping = chatgpt_api_conversation_data.mapping;
          const chatgpt_api_ordered_messages = [];
          let chatgpt_api_current_node_id = chatgpt_api_conversation_data.current_node;
          let chatgpt_api_walk_counter = 0;
          while (chatgpt_api_current_node_id && chatgpt_api_walk_counter < 10000) {
            const chatgpt_api_current_node = chatgpt_api_node_mapping[chatgpt_api_current_node_id];
            if (!chatgpt_api_current_node) { break; }
            const chatgpt_api_node_message = chatgpt_api_current_node.message;
            if (chatgpt_api_node_message && chatgpt_api_node_message.author) {
              const chatgpt_api_author_role = chatgpt_api_node_message.author.role;
              const chatgpt_api_content_type = chatgpt_api_node_message.content?.content_type;
              if ((chatgpt_api_author_role === "user" || chatgpt_api_author_role === "assistant") && (chatgpt_api_content_type === "text" || chatgpt_api_content_type === "multimodal_text")) {
                const chatgpt_api_content_parts = chatgpt_api_node_message.content?.parts || [];
                const chatgpt_api_text_parts = chatgpt_api_content_parts.filter(p => typeof p === "string");
                const chatgpt_api_joined_text = chatgpt_api_text_parts.join("\n");
                if (chatgpt_api_joined_text.length > 0) {
                  chatgpt_api_ordered_messages.unshift({ role: chatgpt_api_author_role, text: chatgpt_api_joined_text });
                }
              }
            }
            chatgpt_api_current_node_id = chatgpt_api_current_node.parent;
            chatgpt_api_walk_counter++;
          }
          if (chatgpt_api_ordered_messages.length > 0) {
            chatgpt_extraction_method_that_succeeded = "api";
            for (const chatgpt_api_msg of chatgpt_api_ordered_messages) {
              const chatgpt_api_role_header = chatgpt_api_msg.role === "user" ? "### User" : "### Assistant";
              conversationMarkdown += `---\n${chatgpt_api_role_header}\n\n${chatgpt_api_msg.text}\n\n`;
            }
            console.log(`[Bookmarklet v${VERSION}] ChatGPT: extracted ${chatgpt_api_ordered_messages.length} messages from backend API`);
          }
        } catch (chatgpt_api_extraction_error) {
          chatgpt_api_strategy_failure_message_or_empty = chatgpt_api_extraction_error.message;
          console.log(`[Bookmarklet v${VERSION}] ChatGPT API extraction failed: ${chatgpt_api_extraction_error.message}, trying React tree`);
        }

        // Strategy 2: React fiber tree -- walks the client-side conversation state.  Needs [data-message-id]
        // elements; the page layout seen in Nov 2026 has none, so there this strategy finds nothing and falls
        // through (kept because it costs nothing and older page layouts may still be in use).
        if (!chatgpt_extraction_method_that_succeeded) {
          try {
            const chatgpt_any_message_element = document.querySelector("[data-message-id]");
            if (chatgpt_any_message_element) {
              const chatgpt_react_fiber_key = Object.keys(chatgpt_any_message_element).find(k => k.startsWith("__reactFiber"));
              if (chatgpt_react_fiber_key) {
                let chatgpt_fiber_walker = chatgpt_any_message_element[chatgpt_react_fiber_key];
                let chatgpt_conversation_object = null;
                for (let chatgpt_depth = 0; chatgpt_depth < 15 && chatgpt_fiber_walker; chatgpt_depth++) {
                  if (chatgpt_fiber_walker.memoizedProps?.conversation) {
                    chatgpt_conversation_object = chatgpt_fiber_walker.memoizedProps.conversation;
                    break;
                  }
                  chatgpt_fiber_walker = chatgpt_fiber_walker.return;
                }
                if (chatgpt_conversation_object) {
                  const chatgpt_symbol_properties = Object.getOwnPropertySymbols(chatgpt_conversation_object);
                  let chatgpt_conversation_tree = null;
                  for (const chatgpt_sym of chatgpt_symbol_properties) {
                    try {
                      const chatgpt_signal_value = chatgpt_conversation_object[chatgpt_sym];
                      const chatgpt_resolved_value = typeof chatgpt_signal_value === "function" ? chatgpt_signal_value() : chatgpt_signal_value;
                      if (chatgpt_resolved_value && typeof chatgpt_resolved_value === "object" && chatgpt_resolved_value.tree && chatgpt_resolved_value.tree.nodes) {
                        chatgpt_conversation_tree = chatgpt_resolved_value.tree;
                        break;
                      }
                    } catch (chatgpt_signal_error) {}
                  }
                  if (chatgpt_conversation_tree) {
                    const chatgpt_all_nodes = chatgpt_conversation_tree.nodes;
                    const chatgpt_leaf_id = chatgpt_conversation_tree.currentLeafId;
                    const chatgpt_node_uuid_to_index = {};
                    for (const chatgpt_idx of Object.keys(chatgpt_all_nodes)) {
                      chatgpt_node_uuid_to_index[chatgpt_all_nodes[chatgpt_idx].id] = chatgpt_idx;
                    }
                    const chatgpt_ordered_branch_messages = [];
                    let chatgpt_current_node_index = chatgpt_node_uuid_to_index[chatgpt_leaf_id];
                    let chatgpt_traversal_safety_counter = 0;
                    while (chatgpt_current_node_index !== undefined && chatgpt_traversal_safety_counter < 10000) {
                      const chatgpt_current_node = chatgpt_all_nodes[chatgpt_current_node_index];
                      if (!chatgpt_current_node) { break; }
                      const chatgpt_node_message = chatgpt_current_node.message;
                      if (chatgpt_node_message && chatgpt_node_message.author) {
                        const chatgpt_author_role = chatgpt_node_message.author.role;
                        const chatgpt_content_type = chatgpt_node_message.content?.content_type;
                        if ((chatgpt_author_role === "user" || chatgpt_author_role === "assistant") && (chatgpt_content_type === "text" || chatgpt_content_type === "multimodal_text")) {
                          const chatgpt_content_parts = chatgpt_node_message.content?.parts || [];
                          const chatgpt_text_only_parts = chatgpt_content_parts.filter(p => typeof p === "string");
                          const chatgpt_joined_text = chatgpt_text_only_parts.join("\n");
                          if (chatgpt_joined_text.length > 0) {
                            chatgpt_ordered_branch_messages.unshift({ role: chatgpt_author_role, text: chatgpt_joined_text });
                          }
                        }
                      }
                      const chatgpt_parent_uuid = chatgpt_current_node.parentId;
                      chatgpt_current_node_index = chatgpt_parent_uuid ? chatgpt_node_uuid_to_index[chatgpt_parent_uuid] : undefined;
                      chatgpt_traversal_safety_counter++;
                    }
                    if (chatgpt_ordered_branch_messages.length > 0) {
                      chatgpt_extraction_method_that_succeeded = "react_tree";
                      for (const chatgpt_msg of chatgpt_ordered_branch_messages) {
                        const chatgpt_role_header = chatgpt_msg.role === "user" ? "### User" : "### Assistant";
                        conversationMarkdown += `---\n${chatgpt_role_header}\n\n${chatgpt_msg.text}\n\n`;
                      }
                      console.log(`[Bookmarklet v${VERSION}] ChatGPT: extracted ${chatgpt_ordered_branch_messages.length} messages from React state tree`);
                    }
                  }
                }
              }
            }
          } catch (chatgpt_react_extraction_error) {
            console.log(`[Bookmarklet v${VERSION}] ChatGPT React tree extraction failed: ${chatgpt_react_extraction_error.message}, falling back to DOM`);
          }
        }

        // Strategy 3: modern ChatGPT DOM (the data-turn-key layout, checked Nov 2026).  The thread is
        // virtualized: only the turns near the viewport exist in the DOM, and older turns are fetched from the
        // server (plain HTTP, GET /backend-api/conversations/<id>/messages?before=..., not a websocket) only when
        // the thread is scrolled to its top.  So we (a) scroll to the top repeatedly until the page has loaded
        // every older turn, then (b) sweep from top to bottom harvesting every turn while it is mounted.  Slower
        // than the API strategy, but it does not use the conversation API, so it can still work when that keeps
        // answering HTTP 429.  The page's own older-turn requests can be rate limited too, so phase (a) watches
        // them and, if they keep failing, sets chatgpt_older_turns_could_not_all_be_loaded_reason (declared by
        // the surrounding code) instead of silently exporting a truncated chat.
        if (!chatgpt_extraction_method_that_succeeded) {
          try {
            if (document.querySelector("[data-turn-key]")) {
              console.log(`[Bookmarklet v${VERSION}] ChatGPT: trying modern DOM extraction (scroll to load every turn, then harvest)`);

              // Wraps inline text in a markdown emphasis marker, keeping leading/trailing spaces outside the marker.
              const chatgpt_wrap_inline_text_in_markdown_marker = (chatgpt_inline_text, chatgpt_marker) => {
                const chatgpt_leading_core_trailing_parts = chatgpt_inline_text.match(/^(\s*)([\s\S]*?)(\s*)$/);
                return chatgpt_leading_core_trailing_parts[2]
                  ? chatgpt_leading_core_trailing_parts[1] + chatgpt_marker + chatgpt_leading_core_trailing_parts[2] + chatgpt_marker + chatgpt_leading_core_trailing_parts[3]
                  : chatgpt_inline_text;
              };

              // Converts a rendered ChatGPT answer (DOM) back to markdown.  Block elements return text padded with
              // blank lines (collapsed later); unknown elements are transparent.
              const chatgpt_convert_dom_node_to_markdown = (chatgpt_dom_node) => {
                if (chatgpt_dom_node.nodeType === 3) { return chatgpt_dom_node.nodeValue.replace(/\s+/g, " "); }
                if (chatgpt_dom_node.nodeType !== 1) { return ""; }
                const chatgpt_tag_name = chatgpt_dom_node.tagName.toLowerCase();
                if (["button", "svg", "script", "style", "noscript", "template", "input", "textarea", "select"].includes(chatgpt_tag_name)) { return ""; }
                const chatgpt_convert_all_child_nodes = () => Array.from(chatgpt_dom_node.childNodes).map((chatgpt_child_node) => chatgpt_convert_dom_node_to_markdown(chatgpt_child_node)).join("");

                // Fenced code block: div[data-code-block] = header (language label) + <code> (older UI: <pre>).
                if (chatgpt_dom_node.hasAttribute("data-code-block") || chatgpt_tag_name === "pre") {
                  const chatgpt_code_element_or_null = chatgpt_dom_node.querySelector("code");
                  const chatgpt_code_text = (chatgpt_code_element_or_null || chatgpt_dom_node).textContent.replace(/\n+$/, "");
                  const chatgpt_language_label_element_or_null = Array.from(chatgpt_dom_node.querySelectorAll("div.truncate")).find((chatgpt_candidate_element) => !chatgpt_candidate_element.closest("code")) || null;
                  let chatgpt_code_language_name = "";
                  if (chatgpt_language_label_element_or_null) {
                    chatgpt_code_language_name = chatgpt_language_label_element_or_null.textContent.trim().toLowerCase();
                    if (chatgpt_code_language_name === "plain text") { chatgpt_code_language_name = ""; }
                    chatgpt_code_language_name = chatgpt_code_language_name.replace(/\s+/g, "");
                  } else if (chatgpt_code_element_or_null) {
                    const chatgpt_language_class_match = String(chatgpt_code_element_or_null.className).match(/language-([\w+#-]+)/);
                    if (chatgpt_language_class_match) { chatgpt_code_language_name = chatgpt_language_class_match[1]; }
                  }
                  const chatgpt_longest_backtick_run_length = Math.max(0, ...(chatgpt_code_text.match(/`+/g) || []).map((chatgpt_backtick_run) => chatgpt_backtick_run.length));
                  const chatgpt_code_fence = "`".repeat(Math.max(3, chatgpt_longest_backtick_run_length + 1));
                  return "\n\n" + chatgpt_code_fence + chatgpt_code_language_name + "\n" + chatgpt_code_text + "\n" + chatgpt_code_fence + "\n\n";
                }

                // Math rendered by KaTeX: the TeX source is kept in an <annotation> element.
                if (chatgpt_dom_node.classList.contains("katex-display") || chatgpt_dom_node.classList.contains("katex")) {
                  const chatgpt_tex_annotation_element_or_null = chatgpt_dom_node.querySelector('annotation[encoding="application/x-tex"]');
                  const chatgpt_tex_source_text = (chatgpt_tex_annotation_element_or_null || chatgpt_dom_node).textContent.trim();
                  return chatgpt_dom_node.classList.contains("katex-display") ? "\n\n$$\n" + chatgpt_tex_source_text + "\n$$\n\n" : "$" + chatgpt_tex_source_text + "$";
                }

                // The page's second renderer (answers carrying widgets: class DilRenderer, data-d-* attributes) marks bold
                // and italic with attributes on plain spans instead of strong/em, and draws a source citation as a
                // clickable badge ("jcccnc.org+2": the +2 only means two more sources) with no link address to keep.
                if (chatgpt_dom_node.hasAttribute("data-d-default-strong")) { return chatgpt_wrap_inline_text_in_markdown_marker(chatgpt_convert_all_child_nodes(), "**"); }
                if (chatgpt_dom_node.getAttribute("data-d-font-style") === "italic") { return chatgpt_wrap_inline_text_in_markdown_marker(chatgpt_convert_all_child_nodes(), "*"); }
                if (chatgpt_dom_node.getAttribute("data-d-component") === "popover-trigger" && chatgpt_dom_node.querySelector('[data-d-component="badge"]')) {
                  const chatgpt_source_badge_label = (chatgpt_dom_node.textContent || "").replace(/\s+/g, " ").trim().replace(/\s*\+\d+$/, "");
                  const chatgpt_text_just_before_source_badge = chatgpt_dom_node.previousSibling ? (chatgpt_dom_node.previousSibling.textContent || "") : "";
                  return chatgpt_source_badge_label ? (chatgpt_text_just_before_source_badge && !/\s$/.test(chatgpt_text_just_before_source_badge) ? " " : "") + "[" + chatgpt_source_badge_label + "]" : "";
                }

                switch (chatgpt_tag_name) {
                  case "br": { return "\n"; }
                  case "hr": { return "\n\n---\n\n"; }
                  case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": {
                    return "\n\n" + "#".repeat(Number(chatgpt_tag_name[1])) + " " + chatgpt_convert_all_child_nodes().replace(/\s*\n\s*/g, " ").trim() + "\n\n";
                  }
                  case "p": { return "\n\n" + chatgpt_convert_all_child_nodes().trim() + "\n\n"; }
                  case "strong": case "b": { return chatgpt_wrap_inline_text_in_markdown_marker(chatgpt_convert_all_child_nodes(), "**"); }
                  case "em": case "i": { return chatgpt_wrap_inline_text_in_markdown_marker(chatgpt_convert_all_child_nodes(), "*"); }
                  case "del": case "s": case "strike": { return chatgpt_wrap_inline_text_in_markdown_marker(chatgpt_convert_all_child_nodes(), "~~"); }
                  case "code": {
                    const chatgpt_inline_code_text = chatgpt_dom_node.textContent;
                    if (!chatgpt_inline_code_text) { return ""; }
                    const chatgpt_inline_code_longest_backtick_run_length = Math.max(0, ...(chatgpt_inline_code_text.match(/`+/g) || []).map((chatgpt_backtick_run) => chatgpt_backtick_run.length));
                    const chatgpt_inline_code_fence = "`".repeat(chatgpt_inline_code_longest_backtick_run_length + 1);
                    const chatgpt_inline_code_padding = (chatgpt_inline_code_text.startsWith("`") || chatgpt_inline_code_text.endsWith("`")) ? " " : "";
                    return chatgpt_inline_code_fence + chatgpt_inline_code_padding + chatgpt_inline_code_text + chatgpt_inline_code_padding + chatgpt_inline_code_fence;
                  }
                  case "a": {
                    let chatgpt_link_text = chatgpt_convert_all_child_nodes().replace(/\s+/g, " ").trim();
                    // Source-citation pills read like "GitHub+3": the "+3" badge only means "3 more sources", which is noise in an export.
                    if (chatgpt_dom_node.matches('a[data-testid="chatgpt-citation"]')) { chatgpt_link_text = chatgpt_link_text.replace(/\s*\+\d+$/, ""); }
                    // ChatGPT appends its own utm_source tracking parameter to outbound links; the model never wrote it.
                    const chatgpt_link_target_url = (chatgpt_dom_node.href || "").replace(/([?&])utm_source=chatgpt\.com(&|$)/, (chatgpt_whole_match, chatgpt_leading_separator, chatgpt_trailing_ampersand_or_end) => chatgpt_trailing_ampersand_or_end ? chatgpt_leading_separator : "");
                    if (!chatgpt_link_text) { return ""; }
                    return chatgpt_link_target_url ? "[" + chatgpt_link_text + "](" + chatgpt_link_target_url + ")" : chatgpt_link_text;
                  }
                  case "img": {
                    // Source-citation pills and source badges carry a tiny favicon image: not content.
                    if (chatgpt_dom_node.closest('a[data-testid="chatgpt-citation"], [data-d-component="popover-trigger"], [data-d-component="favicon"]') || /faviconV2/.test(chatgpt_dom_node.src)) { return ""; }
                    // Alt text can span several lines (a blank line would break the markdown image), so flatten it.
                    return chatgpt_dom_node.src ? "![" + (chatgpt_dom_node.alt || "").replace(/\s+/g, " ").replace(/[\[\]]/g, "").trim() + "](" + chatgpt_dom_node.src + ")" : "";
                  }
                  case "blockquote": {
                    const chatgpt_blockquote_inner_markdown = chatgpt_convert_all_child_nodes().trim();
                    return chatgpt_blockquote_inner_markdown
                      ? "\n\n" + chatgpt_blockquote_inner_markdown.split("\n").map((chatgpt_blockquote_line) => chatgpt_blockquote_line ? "> " + chatgpt_blockquote_line : ">").join("\n") + "\n\n"
                      : "";
                  }
                  case "ul": case "ol": {
                    let chatgpt_next_list_item_number = parseInt(chatgpt_dom_node.getAttribute("start"), 10);
                    if (isNaN(chatgpt_next_list_item_number)) { chatgpt_next_list_item_number = 1; }
                    const chatgpt_list_item_markdown_blocks = Array.from(chatgpt_dom_node.children).filter((chatgpt_child_element) => chatgpt_child_element.tagName.toLowerCase() === "li").map((chatgpt_list_item_element) => {
                      const chatgpt_list_item_marker = chatgpt_tag_name === "ol" ? (chatgpt_next_list_item_number++) + ". " : "- ";
                      // A nested list directly after the item text needs no blank line before it.
                      const chatgpt_list_item_inner_markdown = Array.from(chatgpt_list_item_element.childNodes).map((chatgpt_child_node) => chatgpt_convert_dom_node_to_markdown(chatgpt_child_node)).join("").trim().replace(/\n{2,}(?=(?:- |\d+\. ))/g, "\n");
                      return chatgpt_list_item_marker + chatgpt_list_item_inner_markdown.split("\n").map((chatgpt_item_line, chatgpt_item_line_index) => (chatgpt_item_line_index === 0 || !chatgpt_item_line) ? chatgpt_item_line : " ".repeat(chatgpt_list_item_marker.length) + chatgpt_item_line).join("\n");
                    });
                    return "\n\n" + chatgpt_list_item_markdown_blocks.join("\n") + "\n\n";
                  }
                  case "table": {
                    const chatgpt_table_rows_of_cell_texts = Array.from(chatgpt_dom_node.querySelectorAll("tr")).map((chatgpt_table_row_element) => Array.from(chatgpt_table_row_element.children).filter((chatgpt_cell_element) => /^(td|th)$/i.test(chatgpt_cell_element.tagName)).map((chatgpt_cell_element) => Array.from(chatgpt_cell_element.childNodes).map((chatgpt_child_node) => chatgpt_convert_dom_node_to_markdown(chatgpt_child_node)).join("").trim().replace(/\n+/g, "<br>").replace(/\|/g, "\\|"))).filter((chatgpt_row_of_cell_texts) => chatgpt_row_of_cell_texts.length > 0);
                    if (chatgpt_table_rows_of_cell_texts.length === 0) { return ""; }
                    const chatgpt_table_column_count = Math.max(...chatgpt_table_rows_of_cell_texts.map((chatgpt_row_of_cell_texts) => chatgpt_row_of_cell_texts.length));
                    const chatgpt_format_table_row = (chatgpt_row_of_cell_texts) => "| " + chatgpt_row_of_cell_texts.concat(Array(chatgpt_table_column_count - chatgpt_row_of_cell_texts.length).fill("")).join(" | ") + " |";
                    return "\n\n" + [chatgpt_format_table_row(chatgpt_table_rows_of_cell_texts[0]), "| " + Array(chatgpt_table_column_count).fill("---").join(" | ") + " |"].concat(chatgpt_table_rows_of_cell_texts.slice(1).map(chatgpt_format_table_row)).join("\n") + "\n\n";
                  }
                  case "div": case "section": case "article": case "figure": case "figcaption": case "header": case "footer": case "main": case "details": case "summary": {
                    const chatgpt_block_inner_markdown = chatgpt_convert_all_child_nodes().trim();
                    return chatgpt_block_inner_markdown ? "\n\n" + chatgpt_block_inner_markdown + "\n\n" : "";
                  }
                  default: { return chatgpt_convert_all_child_nodes(); }
                }
              };

              // One turn = one or more user messages plus the answer, in document order.  Plain user text is read
              // from the pre-wrap element (keeps the user's line breaks); answers, and user messages that the page
              // rendered as markdown, are converted back to markdown.
              const chatgpt_collect_messages_from_turn_element = (chatgpt_turn_element) => {
                const chatgpt_collected_messages = [];
                for (const chatgpt_message_element of chatgpt_turn_element.querySelectorAll('[data-user-message-bubble], [data-markdown-text-style="assistant-message"]')) {
                  if (chatgpt_message_element.hasAttribute("data-user-message-bubble")) {
                    const chatgpt_user_text_element = chatgpt_message_element.querySelector(".whitespace-pre-wrap") || chatgpt_message_element;
                    // A plain message is a single text node, so textContent keeps every line break.  When the message
                    // contains markdown (links, lists, hard line breaks) the page renders real elements, and textContent
                    // would drop the line breaks and link addresses, so those go through the markdown converter instead.
                    const chatgpt_user_message_text = (chatgpt_user_text_element.children.length > 0
                      ? chatgpt_convert_dom_node_to_markdown(chatgpt_user_text_element).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n")
                      : (chatgpt_user_text_element.textContent || "")).trim();
                    if (chatgpt_user_message_text) { chatgpt_collected_messages.push({ role: "user", text: chatgpt_user_message_text }); }
                  } else {
                    const chatgpt_assistant_message_markdown = chatgpt_convert_dom_node_to_markdown(chatgpt_message_element).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
                    if (chatgpt_assistant_message_markdown) { chatgpt_collected_messages.push({ role: "assistant", text: chatgpt_assistant_message_markdown }); }
                  }
                }
                return chatgpt_collected_messages;
              };

              // The element that scrolls the thread: nearest scrollable ancestor of the first turn.
              let chatgpt_thread_scroll_container_element = document.querySelector(".thread-scroll-container");
              if (!chatgpt_thread_scroll_container_element) {
                let chatgpt_ancestor_element = document.querySelector("[data-turn-key]").parentElement;
                while (chatgpt_ancestor_element && chatgpt_ancestor_element !== document.documentElement) {
                  const chatgpt_ancestor_overflow_y = getComputedStyle(chatgpt_ancestor_element).overflowY;
                  if ((chatgpt_ancestor_overflow_y === "auto" || chatgpt_ancestor_overflow_y === "scroll") && chatgpt_ancestor_element.scrollHeight > chatgpt_ancestor_element.clientHeight) {
                    chatgpt_thread_scroll_container_element = chatgpt_ancestor_element;
                    break;
                  }
                  chatgpt_ancestor_element = chatgpt_ancestor_element.parentElement;
                }
              }
              if (!chatgpt_thread_scroll_container_element) { chatgpt_thread_scroll_container_element = document.scrollingElement || document.documentElement; }
              // Remember where the user was (measured from the bottom, which stays valid when older turns are
              // added above) so the page can be put back afterwards.
              const chatgpt_distance_from_bottom_before_extraction = chatgpt_thread_scroll_container_element.scrollHeight - chatgpt_thread_scroll_container_element.scrollTop - chatgpt_thread_scroll_container_element.clientHeight;

              // Phase (a): scroll to the top until the page has finished loading every older turn.  The page loads
              // them with fetch() (measured Nov 2026: 3 to 5 seconds per batch of 10 turns, and the server can answer
              // HTTP 429), so a plain timer could stop too early and silently drop the oldest messages.  window.fetch
              // is therefore wrapped while this phase runs, to see when an older-turns request is in flight and how
              // it ended.  The phase is only over when nothing is in flight, nothing failed, and the top then stayed
              // quiet for two rounds in a row.
              let chatgpt_older_turn_requests_in_flight_count = 0;
              let chatgpt_older_turn_requests_started_count = 0;
              let chatgpt_older_turn_requests_failed_in_a_row_count = 0;
              let chatgpt_latest_older_turn_request_failure_text = "";
              let chatgpt_retry_after_delay_requested_by_server_in_milliseconds = 0;
              let chatgpt_latest_older_turn_loading_activity_epoch_milliseconds = Date.now();
              const chatgpt_original_window_fetch_function = window.fetch;
              window.fetch = function (...chatgpt_fetch_arguments) {
                const chatgpt_fetch_promise = chatgpt_original_window_fetch_function.apply(this, chatgpt_fetch_arguments);
                const chatgpt_requested_url_text = String((chatgpt_fetch_arguments[0] && chatgpt_fetch_arguments[0].url) || chatgpt_fetch_arguments[0]);
                if (chatgpt_requested_url_text.indexOf("/messages?before=") !== -1) {
                  chatgpt_older_turn_requests_in_flight_count++;
                  chatgpt_older_turn_requests_started_count++;
                  chatgpt_latest_older_turn_loading_activity_epoch_milliseconds = Date.now();
                  chatgpt_fetch_promise.then((chatgpt_older_turn_response) => {
                    chatgpt_older_turn_requests_in_flight_count--;
                    chatgpt_latest_older_turn_loading_activity_epoch_milliseconds = Date.now();
                    if (chatgpt_older_turn_response.ok) {
                      chatgpt_older_turn_requests_failed_in_a_row_count = 0;
                    } else {
                      chatgpt_older_turn_requests_failed_in_a_row_count++;
                      chatgpt_latest_older_turn_request_failure_text = "HTTP " + chatgpt_older_turn_response.status;
                      const chatgpt_retry_after_header_in_seconds = parseInt(chatgpt_older_turn_response.headers.get("Retry-After"), 10);
                      chatgpt_retry_after_delay_requested_by_server_in_milliseconds = chatgpt_retry_after_header_in_seconds > 0 ? chatgpt_retry_after_header_in_seconds * 1000 : 0;
                    }
                  }, (chatgpt_older_turn_request_error) => {
                    chatgpt_older_turn_requests_in_flight_count--;
                    chatgpt_latest_older_turn_loading_activity_epoch_milliseconds = Date.now();
                    chatgpt_older_turn_requests_failed_in_a_row_count++;
                    chatgpt_latest_older_turn_request_failure_text = "network error: " + chatgpt_older_turn_request_error;
                  });
                }
                return chatgpt_fetch_promise;
              };

              let chatgpt_older_turn_load_round_number = 0;
              let chatgpt_older_turn_load_rounds_without_new_content_count = 0;
              let chatgpt_older_turn_load_rounds_in_failed_state_without_a_new_request_count = 0;
              let chatgpt_older_turn_loading_is_complete = false;
              // True once older turns appeared although the wrapper saw no request, i.e. the page no longer goes
              // through window.fetch and the wrapper is blind; the quiet periods are then much longer.
              let chatgpt_older_turns_arrived_without_the_fetch_wrapper_seeing_a_request = false;
              try {
                while (!chatgpt_older_turn_loading_is_complete && !chatgpt_older_turns_could_not_all_be_loaded_reason) {
                  if (chatgpt_older_turn_load_round_number >= 300) {
                    chatgpt_older_turns_could_not_all_be_loaded_reason = "more than 300 loading rounds were needed";
                    break;
                  }
                  chatgpt_older_turn_load_round_number++;
                  const chatgpt_scroll_height_before_this_round = chatgpt_thread_scroll_container_element.scrollHeight;
                  const chatgpt_first_turn_key_before_this_round = (document.querySelector("[data-turn-key]") || document.body).getAttribute("data-turn-key");
                  const chatgpt_older_turn_requests_started_before_this_round_count = chatgpt_older_turn_requests_started_count;
                  // Step away from the top and back, so that "reached the top" fires again even when the previous
                  // round left the thread at position 0 (needed to try again after a failed request).
                  chatgpt_thread_scroll_container_element.scrollTop = Math.min(400, chatgpt_thread_scroll_container_element.scrollHeight);
                  await chatgpt_sleep_for_milliseconds(150);
                  chatgpt_thread_scroll_container_element.scrollTop = 0;
                  chatgpt_latest_older_turn_loading_activity_epoch_milliseconds = Date.now();
                  const chatgpt_quiet_period_that_ends_a_round_in_milliseconds = chatgpt_older_turns_arrived_without_the_fetch_wrapper_seeing_a_request ? 6000 : 1500;
                  let chatgpt_older_turns_arrived_in_this_round = false;
                  while (true) {
                    await chatgpt_sleep_for_milliseconds(100);
                    const chatgpt_first_turn_key_now = (document.querySelector("[data-turn-key]") || document.body).getAttribute("data-turn-key");
                    if (chatgpt_thread_scroll_container_element.scrollHeight !== chatgpt_scroll_height_before_this_round || chatgpt_first_turn_key_now !== chatgpt_first_turn_key_before_this_round) {
                      chatgpt_older_turns_arrived_in_this_round = true;
                      break;
                    }
                    const chatgpt_milliseconds_since_latest_activity = Date.now() - chatgpt_latest_older_turn_loading_activity_epoch_milliseconds;
                    if (chatgpt_older_turn_requests_in_flight_count > 0) {
                      if (chatgpt_milliseconds_since_latest_activity > 120000) {
                        chatgpt_older_turns_could_not_all_be_loaded_reason = "the server did not answer a request for older messages within 2 minutes";
                        break;
                      }
                    } else if (chatgpt_milliseconds_since_latest_activity >= chatgpt_quiet_period_that_ends_a_round_in_milliseconds) {
                      break;
                    }
                  }
                  if (chatgpt_older_turns_could_not_all_be_loaded_reason) {
                    break;
                  }
                  if (chatgpt_older_turns_arrived_in_this_round) {
                    chatgpt_older_turn_load_rounds_without_new_content_count = 0;
                    chatgpt_older_turn_load_rounds_in_failed_state_without_a_new_request_count = 0;
                    if (chatgpt_older_turn_requests_started_count === chatgpt_older_turn_requests_started_before_this_round_count) { chatgpt_older_turns_arrived_without_the_fetch_wrapper_seeing_a_request = true; }
                    await chatgpt_sleep_for_milliseconds(400);
                  } else if (chatgpt_older_turn_requests_failed_in_a_row_count > 0) {
                    // The page's latest older-turn request failed and nothing arrived.  Measured Nov 2026 with a faked
                    // HTTP 429: the page does not ask again by itself afterwards, and neither scrolling (small, to the
                    // middle, to the bottom) nor focus or wheel events make it ask again.  Waiting is therefore only
                    // worth it while the page might still be retrying on its own, i.e. while a new request keeps
                    // starting; after 3 rounds without one, or 5 failures in a row, the phase ends and the caller
                    // flags the export as incomplete.
                    if (chatgpt_older_turn_requests_started_count > chatgpt_older_turn_requests_started_before_this_round_count) {
                      chatgpt_older_turn_load_rounds_in_failed_state_without_a_new_request_count = 0;
                    } else {
                      chatgpt_older_turn_load_rounds_in_failed_state_without_a_new_request_count++;
                    }
                    if (chatgpt_older_turn_requests_failed_in_a_row_count >= 5 || chatgpt_older_turn_load_rounds_in_failed_state_without_a_new_request_count >= 3) {
                      chatgpt_older_turns_could_not_all_be_loaded_reason = "the page's request for older messages failed (" + chatgpt_latest_older_turn_request_failure_text + ", " + chatgpt_older_turn_requests_failed_in_a_row_count + " in a row) and the page did not retry";
                    } else {
                      const chatgpt_milliseconds_to_wait_for_the_page_to_retry = Math.min(30000, Math.max(chatgpt_retry_after_delay_requested_by_server_in_milliseconds, 4000));
                      chatgpt_show_progress_message_in_overlay("ChatGPT is refusing to send older messages (" + chatgpt_latest_older_turn_request_failure_text + "); waiting " + Math.round(chatgpt_milliseconds_to_wait_for_the_page_to_retry / 1000) + " s to see whether the page tries again (check " + chatgpt_older_turn_load_rounds_in_failed_state_without_a_new_request_count + " of 3)...");
                      await chatgpt_sleep_for_milliseconds(chatgpt_milliseconds_to_wait_for_the_page_to_retry);
                    }
                  } else {
                    chatgpt_older_turn_load_rounds_without_new_content_count++;
                    if (chatgpt_older_turn_load_rounds_without_new_content_count >= 2) { chatgpt_older_turn_loading_is_complete = true; }
                  }
                  chatgpt_show_progress_message_in_overlay("loading older messages (round " + chatgpt_older_turn_load_round_number + ")...");
                }
              } finally {
                window.fetch = chatgpt_original_window_fetch_function;
              }
              console.log(`[Bookmarklet v${VERSION}] ChatGPT: older-turn loading ended after ${chatgpt_older_turn_load_round_number} rounds, ${chatgpt_older_turn_requests_started_count} older-turn requests seen, complete=${chatgpt_older_turn_loading_is_complete}${chatgpt_older_turns_could_not_all_be_loaded_reason ? ", PROBLEM: " + chatgpt_older_turns_could_not_all_be_loaded_reason : ""}`);

              // Phase (b): sweep top to bottom in steps of 70 percent of the viewport (steps never exceed one viewport,
              // so every turn is on screen at some step) and harvest each turn the first time it is seen, again
              // whenever its text length changed (late rendering).  Map keeps first-seen order = document order.
              const chatgpt_harvested_turns_by_turn_key = new Map();
              chatgpt_thread_scroll_container_element.scrollTop = 0;
              await chatgpt_sleep_for_milliseconds(400);
              for (let chatgpt_sweep_step_number = 0; chatgpt_sweep_step_number < 5000; chatgpt_sweep_step_number++) {
                for (const chatgpt_mounted_turn_element of document.querySelectorAll("[data-turn-key]")) {
                  const chatgpt_mounted_turn_key = chatgpt_mounted_turn_element.getAttribute("data-turn-key");
                  const chatgpt_mounted_turn_text_length = chatgpt_mounted_turn_element.textContent.length;
                  const chatgpt_previously_harvested_turn = chatgpt_harvested_turns_by_turn_key.get(chatgpt_mounted_turn_key);
                  if (!chatgpt_previously_harvested_turn || chatgpt_previously_harvested_turn.text_length_when_harvested !== chatgpt_mounted_turn_text_length) {
                    chatgpt_harvested_turns_by_turn_key.set(chatgpt_mounted_turn_key, { text_length_when_harvested: chatgpt_mounted_turn_text_length, messages: chatgpt_collect_messages_from_turn_element(chatgpt_mounted_turn_element) });
                  }
                }
                chatgpt_show_progress_message_in_overlay("reading messages (" + chatgpt_harvested_turns_by_turn_key.size + " turns so far)...");
                if (chatgpt_thread_scroll_container_element.scrollTop + chatgpt_thread_scroll_container_element.clientHeight >= chatgpt_thread_scroll_container_element.scrollHeight - 4) { break; }
                const chatgpt_scroll_top_before_step = chatgpt_thread_scroll_container_element.scrollTop;
                chatgpt_thread_scroll_container_element.scrollTop = chatgpt_scroll_top_before_step + Math.max(200, Math.floor(chatgpt_thread_scroll_container_element.clientHeight * 0.7));
                await chatgpt_sleep_for_milliseconds(250);
                if (chatgpt_thread_scroll_container_element.scrollTop === chatgpt_scroll_top_before_step) { break; }
              }
              chatgpt_thread_scroll_container_element.scrollTop = chatgpt_thread_scroll_container_element.scrollHeight - chatgpt_thread_scroll_container_element.clientHeight - chatgpt_distance_from_bottom_before_extraction;

              let chatgpt_harvested_message_count = 0;
              for (const chatgpt_harvested_turn of chatgpt_harvested_turns_by_turn_key.values()) {
                for (const chatgpt_harvested_message of chatgpt_harvested_turn.messages) {
                  conversationMarkdown += `---\n${chatgpt_harvested_message.role === "user" ? "### User" : "### Assistant"}\n\n${chatgpt_harvested_message.text}\n\n`;
                  chatgpt_harvested_message_count++;
                }
              }
              if (chatgpt_harvested_message_count > 0) {
                chatgpt_extraction_method_that_succeeded = "dom_modern";
                console.log(`[Bookmarklet v${VERSION}] ChatGPT: extracted ${chatgpt_harvested_message_count} messages from ${chatgpt_harvested_turns_by_turn_key.size} turns via modern DOM`);
              }
            }
          } catch (chatgpt_modern_dom_extraction_error) {
            console.log(`[Bookmarklet v${VERSION}] ChatGPT modern DOM extraction failed: ${chatgpt_modern_dom_extraction_error.message}, trying legacy DOM`);
          }
        }

        // Strategy 4: legacy DOM scraping (div[data-message-author-role], the pre-2026 page layout) -- captures only
        // what is currently visible in the viewport.
        if (!chatgpt_extraction_method_that_succeeded) {
          console.log(`[Bookmarklet v${VERSION}] ChatGPT: falling back to DOM scraping`);
          const chatgpt_dom_message_elements = document.querySelectorAll("div[data-message-author-role]");
          const chatgpt_dom_message_array = Array.from(chatgpt_dom_message_elements);
          for (let i = 0; i < chatgpt_dom_message_array.length; i++) {
            const chatgpt_dom_current_message = chatgpt_dom_message_array[i];
            const chatgpt_dom_current_role = chatgpt_dom_current_message.getAttribute("data-message-author-role");
            if (chatgpt_dom_current_role === "user") {
              const chatgpt_dom_pre_wrap_element = chatgpt_dom_current_message.querySelector(".whitespace-pre-wrap");
              const chatgpt_dom_user_text = chatgpt_dom_pre_wrap_element
                ? (chatgpt_dom_pre_wrap_element.innerText || chatgpt_dom_pre_wrap_element.textContent || "").trim()
                : (chatgpt_dom_current_message.textContent || "").trim();
              if (chatgpt_dom_user_text) { conversationMarkdown += `---\n### User\n\n${chatgpt_dom_user_text}\n\n`; }
            } else if (chatgpt_dom_current_role === "assistant") {
              const chatgpt_dom_assistant_text = (chatgpt_dom_current_message.textContent || "").trim();
              if (chatgpt_dom_assistant_text) { conversationMarkdown += `### Assistant\n\n${chatgpt_dom_assistant_text}\n\n`; }
            }
          }
          if (conversationMarkdown) { chatgpt_extraction_method_that_succeeded = "dom"; }
        }

        chatgpt_remove_progress_overlay();
        if (!conversationMarkdown) {
          console.log(`[Bookmarklet v${VERSION}] ERROR: No conversation content extracted from ChatGPT`);
          const chatgpt_rate_limit_hint_text = chatgpt_api_strategy_failure_message_or_empty.indexOf("429") !== -1 ? "ChatGPT is rate limiting requests. Wait a few minutes, then try again.\n" : "";
          alert(`No conversation found to export\n\nBookmarklet v${VERSION}\nSite: ChatGPT\nAll 4 extraction strategies failed.\nChatGPT data API: ${chatgpt_api_strategy_failure_message_or_empty || "returned no usable messages"}\n${chatgpt_rate_limit_hint_text}Check browser console for details.`);
          return;
        }

        filename = (chatgpt_conversation_title_from_api_or_empty || document.title).replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
        // The two DOM strategies read what the page shows rather than the server's record, so the file says so; and
        // an export that is missing the oldest turns must never look complete.
        let chatgpt_note_lines_for_top_of_export_markdown = "";
        if (chatgpt_extraction_method_that_succeeded === "dom_modern" || chatgpt_extraction_method_that_succeeded === "dom") {
          chatgpt_note_lines_for_top_of_export_markdown += "> Export note: this export was read from the page itself, not from ChatGPT's data API. It contains your messages and the answers shown on screen, as displayed (the page has already rendered markdown, so backticks, trailing backslashes and repeated spaces you typed may be missing); intermediate work steps hidden behind \"Worked for ...\" and file attachments are not included.\n\n";
        }
        if (chatgpt_older_turns_could_not_all_be_loaded_reason) {
          chatgpt_note_lines_for_top_of_export_markdown += "> WARNING: this export is INCOMPLETE. ChatGPT would not send the earlier part of this conversation (" + chatgpt_older_turns_could_not_all_be_loaded_reason + "). Only the part that was already loaded is included. Wait a few minutes, then run the bookmarklet again.\n\n";
        }
        const fullMarkdown = `[${siteName}](${url})\n\n${chatgpt_note_lines_for_top_of_export_markdown}${conversationMarkdown}`;
        const blob = new Blob([fullMarkdown], { type: "text/markdown" });
        const downloadLink = document.createElement("a");
        downloadLink.href = URL.createObjectURL(blob);
        downloadLink.download = `${filename || "chat_export"}.md`;
        downloadLink.click();
        console.log(`[Bookmarklet v${VERSION}] Download triggered: ${filename || "chat_export"}.md (method: ${chatgpt_extraction_method_that_succeeded})`);
        if (chatgpt_older_turns_could_not_all_be_loaded_reason) {
          alert(`Export is INCOMPLETE\n\nBookmarklet v${VERSION}\nChatGPT would not send the earlier part of this conversation:\n${chatgpt_older_turns_could_not_all_be_loaded_reason}\n\nThe file contains only the part that was already loaded. Wait a few minutes, then run the bookmarklet again.`);
        }
      })();
      return; // Exit early -- async handler completes the download
    }
    // Fallback for ChatGPT pages without a /c/ path (e.g. temporary chats at /?temporary-chat=true).
    // The 4-strategy async block above only runs when a conversation ID is in the URL or the page has
    // modern data-turn-key elements, but temporary chats on the legacy page layout have messages in the
    // DOM despite having no /c/ path.  Scrape them here.
    const chatgpt_temp_chat_dom_elements = document.querySelectorAll("div[data-message-author-role]");
    const chatgpt_temp_chat_dom_array = Array.from(chatgpt_temp_chat_dom_elements);
    for (let chatgpt_temp_index = 0; chatgpt_temp_index < chatgpt_temp_chat_dom_array.length; chatgpt_temp_index++) {
      const chatgpt_temp_current_message = chatgpt_temp_chat_dom_array[chatgpt_temp_index];
      const chatgpt_temp_current_role = chatgpt_temp_current_message.getAttribute("data-message-author-role");
      if (chatgpt_temp_current_role === "user") {
        const chatgpt_temp_pre_wrap_element = chatgpt_temp_current_message.querySelector(".whitespace-pre-wrap");
        const chatgpt_temp_user_text = chatgpt_temp_pre_wrap_element
          ? (chatgpt_temp_pre_wrap_element.innerText || chatgpt_temp_pre_wrap_element.textContent || "").trim()
          : (chatgpt_temp_current_message.textContent || "").trim();
        if (chatgpt_temp_user_text) { conversationMarkdown += `---\n### User\n\n${chatgpt_temp_user_text}\n\n`; }
      } else if (chatgpt_temp_current_role === "assistant") {
        const chatgpt_temp_assistant_text = (chatgpt_temp_current_message.textContent || "").trim();
        if (chatgpt_temp_assistant_text) { conversationMarkdown += `### Assistant\n\n${chatgpt_temp_assistant_text}\n\n`; }
      }
    }
    if (conversationMarkdown) {
      console.log(`[Bookmarklet v${VERSION}] ChatGPT: extracted ${chatgpt_temp_chat_dom_array.length} messages via DOM (no /c/ path, likely temporary chat)`);
    }
    filename = document.title.replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  } else if (hostname.includes("perplexity.ai")) {
    siteName = "Perplexity";
    // Perplexity uses virtualized/lazy-loaded DOM, so we fetch data via their REST API
    // Extract thread ID from URL: /search/{threadId} or similar patterns
    const pathMatch = window.location.pathname.match(/\/search\/([^/?]+)/);
    const threadId = pathMatch ? pathMatch[1] : null;
    if (threadId) {
      // Use async IIFE to fetch API data - this makes the bookmarklet async
      (async () => {
        try {
          const response = await fetch(`/rest/thread/${threadId}`, { credentials: "include" });
          if (!response.ok) throw new Error(`API returned ${response.status}`);
          const data = await response.json();
          const entries = data.entries || [];
          entries.forEach(entry => {
            try {
              const steps = JSON.parse(entry.text);
              const userQuery = steps.find(s => s.step_type === "INITIAL_QUERY")?.content?.query;
              const finalStep = steps.find(s => s.step_type === "FINAL")?.content?.answer;
              if (userQuery) {
                conversationMarkdown += `---\n### User\n\n${userQuery}\n\n`;
              }
              if (finalStep) {
                try {
                  const answerObj = JSON.parse(finalStep);
                  if (answerObj.answer) {
                    conversationMarkdown += `### Assistant\n\n${answerObj.answer}\n\n`;
                  }
                } catch {
                  conversationMarkdown += `### Assistant\n\n${finalStep}\n\n`;
                }
              }
            } catch {}
          });
          // Generate and trigger download
          filename = document.title.replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
          const fullMarkdown = `[${siteName}](${url})\n\n${conversationMarkdown}`;
          const blob = new Blob([fullMarkdown], { type: "text/markdown" });
          const downloadLink = document.createElement("a");
          downloadLink.href = URL.createObjectURL(blob);
          downloadLink.download = `${filename || "chat_export"}.md`;
          downloadLink.click();
        } catch (e) {
          alert(`Failed to fetch Perplexity thread: ${e.message}`);
        }
      })();
      return; // Exit early - async handler will complete the download
    }
    // Fallback to DOM scraping if API fails or no thread ID found
    const userQueryElements = document.querySelectorAll('[class*="group/query"]');
    const answerBlocks = document.querySelectorAll('div[class*="prose dark:prose-invert inline leading-relaxed"]');
    userQueryElements.forEach((queryEl, idx) => {
      const userQuery = queryEl.textContent?.trim();
      if (!userQuery) return;
      conversationMarkdown += `---\n### User\n\n${userQuery}\n\n`;
      if (idx < answerBlocks.length) {
        let answerText = answerBlocks[idx].innerText?.trim() || "";
        answerText = answerText.replace(/^(Sources|Reviewed \d+ sources?)\s*/gi, "")
                               .replace(/\n{3,}/g, "\n\n")
                               .trim();
        if (answerText) {
          conversationMarkdown += `### Assistant\n\n${answerText}\n\n`;
        }
      }
    });
    filename = document.title.replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  } else if (hostname.includes("deepseek.com")) {
    siteName = "DeepSeek";
    const messages = document.querySelectorAll("div.fbb737a4, div.ds-markdown");
    messages.forEach(msg => {
      const header = msg.classList.contains("fbb737a4") ? "### User" : "### Assistant";
      const text = msg.innerText.trim();
      if (text) {
        conversationMarkdown += `${header}\n\n${text}\n\n---\n\n`;
      }
    });
    filename = document.title.replace(" - DeepSeek", "").trim().replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  } else if (hostname.includes("openrouter.ai")) {
    siteName = "OpenRouter";
    const lines = document.body.innerText.split("\n").map(l => l.trim()).filter(l => l);
    let firstQuery = "";
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (line === "Chris" || line === "User") {
        i++;
        if (i < lines.length) {
          const query = lines[i];
          if (!firstQuery) {
            firstQuery = query.substring(0, 60);
          }
          conversationMarkdown += `---\n### User\n\n${query}\n\n`;
          i++;
          while (i < lines.length && lines[i].match(/(minute|hour|day|month)s? ago/)) {
            i++;
          }
        }
      } else if (line.match(/.*(free|paid)\)$/) || line === "Deleted") {
        const model = line === "Deleted" ? "Assistant" : line;
        conversationMarkdown += `### Assistant (${model})\n\n`;
        i++;
        if (lines[i]?.startsWith("Reasoning")) {
          conversationMarkdown += `**${lines[i]}**\n\n`;
          i += 2;
          while (i < lines.length && lines[i] !== "Collapse reasoning") {
            conversationMarkdown += lines[i] + "\n\n";
            i++;
          }
          i++;
        }
        let response = "";
        while (i < lines.length && !lines[i].match(/(minute|hour|day|month)s? ago/)) {
          if (lines[i] === "Chris" || lines[i] === "User" || lines[i].match(/.*(free|paid)\)$/) || lines[i] === "Deleted") {
            break;
          }
          response += lines[i] + "\n\n";
          i++;
        }
        if (response) {
          conversationMarkdown += response;
        }
        while (i < lines.length && lines[i].match(/(minute|hour|day|month)s? ago/)) {
          i++;
        }
      } else {
        i++;
      }
    }
    filename = firstQuery.replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "openrouter_chat";
  } else if (hostname.includes("claude.ai")) {
    siteName = "Claude";
    // Use Claude's API for reliable extraction including artifacts
    const claude_chat_id_from_url = window.location.pathname.split("/").pop();
    if (claude_chat_id_from_url) {
      (async () => {
        try {
          const claude_org_api_response = await fetch("/api/organizations", { credentials: "include" });
          if (!claude_org_api_response.ok) { throw new Error("Failed to fetch organizations"); }
          const claude_organizations_list = await claude_org_api_response.json();
          if (!claude_organizations_list.length) { throw new Error("No organizations found"); }
          let claude_conversation_data = null;
          for (const claude_candidate_org of claude_organizations_list) {
            const claude_candidate_org_response = await fetch(
              `/api/organizations/${claude_candidate_org.uuid}/chat_conversations/${claude_chat_id_from_url}?tree=True&rendering_mode=messages&render_all_tools=true`,
              { credentials: "include" }
            );
            if (claude_candidate_org_response.ok) {
              claude_conversation_data = await claude_candidate_org_response.json();
              break;
            }
          }
          if (!claude_conversation_data) { throw new Error("Chat not found in any organization"); }
          const claude_chat_messages_array = claude_conversation_data.chat_messages || [];
          claude_chat_messages_array.forEach(claude_single_message => {
            const claude_message_sender_is_human = claude_single_message.sender === "human";
            const claude_message_role_header = claude_message_sender_is_human ? "### User" : "### Assistant";
            const claude_content_blocks_array = claude_single_message.content || [];
            let claude_assembled_message_text = "";
            let claude_assembled_artifact_sections = "";
            claude_content_blocks_array.forEach(claude_content_block => {
              if (claude_content_block.type === "text" && claude_content_block.text) {
                const claude_text_without_unsupported_block_markers = claude_content_block.text
                  .replace(/\n```\nThis block is not supported on your current device yet\.\n```\n/g, "")
                  .trim();
                if (claude_text_without_unsupported_block_markers) {
                  claude_assembled_message_text += claude_text_without_unsupported_block_markers + "\n\n";
                }
              } else if (claude_content_block.type === "tool_use" && claude_content_block.input) {
                if (claude_content_block.name === "create_file" && claude_content_block.input.file_text) {
                  const claude_artifact_file_name = claude_content_block.input.path
                    ? claude_content_block.input.path.split("/").pop()
                    : "artifact";
                  const claude_artifact_description_text = claude_content_block.input.description || "";
                  claude_assembled_artifact_sections += `\n---\n#### Artifact: ${claude_artifact_file_name}\n`;
                  if (claude_artifact_description_text) {
                    claude_assembled_artifact_sections += `*${claude_artifact_description_text}*\n\n`;
                  }
                  claude_assembled_artifact_sections += claude_content_block.input.file_text + "\n\n";
                }
              }
            });
            const claude_combined_text_with_artifacts = (claude_assembled_message_text + claude_assembled_artifact_sections).trim();
            if (claude_combined_text_with_artifacts) {
              conversationMarkdown += `---\n${claude_message_role_header}\n\n${claude_combined_text_with_artifacts}\n\n`;
            }
          });
          filename = document.title.replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
          const fullMarkdown = `[${siteName}](${url})\n\n${conversationMarkdown}`;
          const blob = new Blob([fullMarkdown], { type: "text/markdown" });
          const downloadLink = document.createElement("a");
          downloadLink.href = URL.createObjectURL(blob);
          downloadLink.download = `${filename || "chat_export"}.md`;
          downloadLink.click();
        } catch (claude_api_extraction_error) {
          console.log(`[Bookmarklet v${VERSION}] Claude API extraction failed: ${claude_api_extraction_error.message}, falling back to DOM`);
          // DOM fallback: use data-testid to distinguish user vs assistant
          const claude_dom_message_elements = document.querySelectorAll("div[data-test-render-count]");
          claude_dom_message_elements.forEach(claude_dom_msg_element => {
            const claude_dom_msg_contains_user_testid = !!claude_dom_msg_element.querySelector('[data-testid="user-message"]');
            const claude_dom_role_header = claude_dom_msg_contains_user_testid ? "### User" : "### Assistant";
            const claude_dom_msg_text = claude_dom_msg_element.innerText.trim();
            if (claude_dom_msg_text) {
              conversationMarkdown += `---\n${claude_dom_role_header}\n\n${claude_dom_msg_text}\n\n`;
            }
          });
          filename = document.title.replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
          const fullMarkdown = `[${siteName}](${url})\n\n${conversationMarkdown}`;
          const blob = new Blob([fullMarkdown], { type: "text/markdown" });
          const downloadLink = document.createElement("a");
          downloadLink.href = URL.createObjectURL(blob);
          downloadLink.download = `${filename || "chat_export"}.md`;
          downloadLink.click();
        }
      })();
      return;
    }
    // Fallback for non-chat Claude pages
    filename = document.title.replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  } else if (hostname.includes("gemini.google.com")) {
    siteName = "Gemini";
    const containers = document.querySelectorAll(".conversation-container");
    containers.forEach(container => {
      const userQuery = container.querySelector("user-query");
      const modelResponse = container.querySelector("model-response");
      if (userQuery) {
        const userText = userQuery.innerText?.trim();
        if (userText) {
          conversationMarkdown += `---\n### User\n\n${userText}\n\n`;
        }
      }
      if (modelResponse) {
        let modelText = modelResponse.innerText?.trim();
        if (modelText) {
          // Remove "Show thinking" prefix if present
          if (modelText.startsWith("Show thinking")) {
            modelText = modelText.replace(/^Show thinking\s*/, "");
          }
          conversationMarkdown += `### Assistant\n\n${modelText}\n\n`;
        }
      }
    });
    // Get conversation title from active conversation in sidebar
    const activeConv = document.querySelector(".conversation.active, .conversation.selected, .conversation[aria-current=\"page\"]");
    const convTitle = activeConv?.querySelector(".conversation-title")?.textContent?.trim();
    filename = (convTitle || document.title).replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "gemini_chat";
  } else if (hostname.includes("aistudio.google.com")) {
    siteName = "Google AI Studio";
    const containers = document.querySelectorAll(".chat-turn-container");
    containers.forEach(container => {
      const isUser = container.classList.contains("user");
      const isModel = container.classList.contains("model");
      if (isUser || isModel) {
        const header = isUser ? "### User" : "### Assistant";
        let text = (container.textContent || "").trim();
        // Remove UI button text and labels
        text = text.replace(/^(edit|more_vert|User|Model|Thoughts|Expand to view model thoughts|chevron_right|content_copy|thumb_up|thumb_down|flag|share)+\s*/g, "")
                   .replace(/\s+(edit|more_vert|content_copy|thumb_up|thumb_down|flag|share)\s*$/g, "")
                   .replace(/Google Search Suggestions.*$/s, "")
                   .trim();
        if (text) {
          conversationMarkdown += `---\n${header}\n\n${text}\n\n`;
        }
      }
    });
    // Get chat name from h1 element
    const chatName = document.querySelector("h1")?.textContent?.trim();
    filename = (chatName || document.title).replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "ai_studio_chat";
  } else if (hostname.includes("grok.com") || (hostname.includes("x.com") && url.includes("/i/grok"))) {
    siteName = "Grok";
    console.log(`[Bookmarklet v${VERSION}] Detected Grok interface`);
    
    // Check if this is the new x.com/i/grok interface
    if (hostname.includes("x.com") && url.includes("/i/grok")) {
      console.log(`[Bookmarklet v${VERSION}] Using X.com Grok extraction`);
      
      // New X.com embedded Grok interface
      const primaryCol = document.querySelector('[data-testid="primaryColumn"]');
      console.log(`[Bookmarklet v${VERSION}] primaryColumn found:`, !!primaryCol);
      
      if (primaryCol) {
        const fullText = primaryCol.innerText;
        const lines = fullText.split('\n').map(l => l.trim()).filter(l => l.length > 0);
        console.log(`[Bookmarklet v${VERSION}] Total lines:`, lines.length);
        console.log(`[Bookmarklet v${VERSION}] First 5 lines:`, lines.slice(0, 5));
        
        // Find where "Thought for" or "Thoughts" appears - this separates user message from Grok response
        let thoughtIndex = lines.findIndex(l => l.includes('Thought for'));
        console.log(`[Bookmarklet v${VERSION}] "Thought for" index:`, thoughtIndex);
        
        if (thoughtIndex === -1) {
          thoughtIndex = lines.findIndex(l => l === 'Thoughts');
          console.log(`[Bookmarklet v${VERSION}] "Thoughts" index:`, thoughtIndex);
        }
        
        if (thoughtIndex > 0) {
          console.log(`[Bookmarklet v${VERSION}] Found separator at line ${thoughtIndex}`);
          
          // Extract user message (everything before "Thought for"/"Thoughts")
          const userMessage = lines.slice(0, thoughtIndex).filter(l => 
            !l.includes('See new posts') && 
            !l.includes('Home') && 
            !l.includes('Explore') &&
            l.length > 10
          ).join('\n');
          
          // Extract Grok response (everything from "Thought for"/"Thoughts" onwards)
          const grokResponse = lines.slice(thoughtIndex).join('\n');
          
          console.log(`[Bookmarklet v${VERSION}] User message length:`, userMessage.length);
          console.log(`[Bookmarklet v${VERSION}] Grok response length:`, grokResponse.length);
          
          if (userMessage) {
            conversationMarkdown += `---\n### User\n\n${userMessage}\n\n`;
            filename = userMessage.substring(0, 60);
          }
          
          if (grokResponse) {
            conversationMarkdown += `### Grok\n\n${grokResponse}\n\n`;
          }
        } else {
          console.log(`[Bookmarklet v${VERSION}] ERROR: No separator found (thoughtIndex=${thoughtIndex})`);
          console.log(`[Bookmarklet v${VERSION}] Lines around potential separator:`, lines.slice(0, 10));
        }
      } else {
        console.log(`[Bookmarklet v${VERSION}] ERROR: primaryColumn not found`);
      }
    } else {
      // Current grok.com interface (Dec 2026+): messages carry data-testid="user-message"
      // or data-testid="assistant-message".  The old .message-bubble class no longer exists.
      // "Thought for Xs" traces live inside the assistant-message div and must be stripped
      // from innerText since they are nested child elements whose text is included.
      const grok_scroller_element = document.querySelector('[data-testid="chat-transcript-scroller"]');
      const grok_all_message_elements_in_document_order = (grok_scroller_element || document)
        .querySelectorAll('[data-testid="user-message"], [data-testid="assistant-message"]');
      let grok_first_user_message_text_for_filename = "";

      grok_all_message_elements_in_document_order.forEach(grok_single_message_element => {
        const grok_message_is_from_user = grok_single_message_element.getAttribute('data-testid') === "user-message";
        let grok_message_visible_text = (grok_single_message_element.innerText || "").trim();

        // Strip role prefix: user messages start with "You\n", assistant with "Grok\n"
        if (grok_message_is_from_user && grok_message_visible_text.startsWith("You\n")) {
          grok_message_visible_text = grok_message_visible_text.substring(4).trim();
        } else if (!grok_message_is_from_user && grok_message_visible_text.startsWith("Grok\n")) {
          grok_message_visible_text = grok_message_visible_text.substring(5).trim();
        }

        // Strip "Thought for Xs" trace text from assistant messages
        if (!grok_message_is_from_user) {
          const grok_thinking_trace_element = grok_single_message_element.querySelector('[data-testid="conversation-thought"]');
          if (grok_thinking_trace_element) {
            const grok_thinking_trace_text = (grok_thinking_trace_element.innerText || "").trim();
            if (grok_thinking_trace_text && grok_message_visible_text.startsWith(grok_thinking_trace_text)) {
              grok_message_visible_text = grok_message_visible_text.substring(grok_thinking_trace_text.length).trim();
            }
          }
        }

        if (!grok_message_visible_text) { return; }

        const grok_role_header = grok_message_is_from_user ? "### User" : "### Grok";
        conversationMarkdown += `---\n${grok_role_header}\n\n${grok_message_visible_text}\n\n`;

        if (grok_message_is_from_user && !grok_first_user_message_text_for_filename) {
          grok_first_user_message_text_for_filename = grok_message_visible_text.substring(0, 60);
        }
      });

      filename = grok_first_user_message_text_for_filename;
    }
    
    // Generate filename from first user message or title
    filename = (filename || document.title).replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "grok_chat";
  } else if (hostname.includes("x.com") || hostname.includes("twitter.com")) {
    siteName = "X";
    const articles = document.querySelectorAll('article[data-testid="tweet"]');
    let originalPosterHandle = "";
    let firstTweetText = "";
    
    articles.forEach((article, idx) => {
      // Extract handle from user link
      const userNameEl = article.querySelector('[data-testid="User-Name"]');
      const userLinks = userNameEl ? Array.from(userNameEl.querySelectorAll('a[href^="/"]')) : [];
      let handle = "";
      for (const a of userLinks) {
        const href = a.getAttribute("href");
        if (href && href.startsWith("/") && !href.includes("/status/") && href.length > 1) {
          handle = href;
          break;
        }
      }
      
      // Get display name
      const displayName = userNameEl?.querySelector("span span")?.textContent || "";
      
      // Get tweet text
      const tweetTextEl = article.querySelector('[data-testid="tweetText"]');
      const fullText = tweetTextEl?.innerText || "";
      
      // Get timestamp
      const timestamp = article.querySelector("time")?.getAttribute("datetime") || "";
      const formattedTime = timestamp ? new Date(timestamp).toLocaleString() : "";
      
      // Get images (filter to actual content images, not emoji or avatars)
      const images = Array.from(article.querySelectorAll("img"))
        .map(img => img.src)
        .filter(src => src && src.includes("pbs.twimg.com") && !src.includes("profile_images") && !src.includes("emoji"));
      
      // Get link card URL if present
      const cardLink = article.querySelector('[data-testid="card.wrapper"] a')?.href || "";
      
      // Track the original poster (first tweet's author)
      if (idx === 0) {
        originalPosterHandle = handle;
        firstTweetText = fullText.substring(0, 60);
      }
      
      // Determine if this is from the original poster or a reply
      const isOriginalPosterPost = handle === originalPosterHandle;
      const authorLabel = isOriginalPosterPost ? `**${displayName}** (${handle})` : `**${displayName}** (${handle}) — Reply`;
      
      // Build the markdown for this tweet
      conversationMarkdown += `---\n### ${authorLabel}\n`;
      if (formattedTime) {
        conversationMarkdown += `*${formattedTime}*\n\n`;
      }
      conversationMarkdown += `${fullText}\n\n`;
      
      // Add images
      if (images.length > 0) {
        images.forEach((imgSrc, imgIdx) => {
          // Use larger image format instead of 'small'
          const largerSrc = imgSrc.replace("name=small", "name=large");
          conversationMarkdown += `![Image ${imgIdx + 1}](${largerSrc})\n\n`;
        });
      }
      
      // Add card link if present
      if (cardLink) {
        conversationMarkdown += `🔗 [Link](${cardLink})\n\n`;
      }
    });
    
    // Generate filename from first tweet text or title
    filename = (firstTweetText || document.title).replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "x_thread";
  } else if (hostname.includes("copilot.microsoft.com")) {
    siteName = "Microsoft Copilot";
    const articles = document.querySelectorAll('div[role="article"]');
    
    articles.forEach((article, idx) => {
      const text = article.innerText?.trim();
      if (!text || text.length < 10) return;
      
      // Determine if this is a user or assistant message based on class
      const isUser = article.classList.contains("group/user-message");
      const isAssistant = article.classList.contains("group/ai-message");
      
      if (isUser) {
        // Remove "You said" prefix if present
        const cleanText = text.replace(/^You said\s*/i, '').trim();
        conversationMarkdown += `---\n### User\n\n${cleanText}\n\n`;
        if (idx === 0) {
          filename = cleanText.substring(0, 60);
        }
      } else if (isAssistant) {
        // Remove "Copilot said" and "See my thinking" prefixes if present
        const cleanText = text
          .replace(/^Copilot said\s*/i, '')
          .replace(/^See my thinking\s*/i, '')
          .trim();
        conversationMarkdown += `### Assistant\n\n${cleanText}\n\n`;
      }
    });
    
    filename = (filename || document.title).replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "copilot_chat";
  } else if (hostname.includes("m365.cloud.microsoft")) {
    siteName = "Microsoft 365 Copilot";
    // M365 Copilot (BizChat) uses Fluent AI components with a virtualizer.
    // Each conversation turn is a div[data-virtualizer-index] containing a
    // .fai-UserMessage article and a .fai-CopilotMessage article.
    const m365_feed_container = document.querySelector('[role="feed"]');
    if (m365_feed_container) {
      const m365_virtualized_turn_elements = m365_feed_container.querySelectorAll('[data-virtualizer-index]');
      m365_virtualized_turn_elements.forEach((m365_single_turn_element, m365_turn_index) => {
        // Extract user message from the dedicated message div
        const m365_user_message_content_div = m365_single_turn_element.querySelector('.fai-UserMessage .fai-UserMessage__message');
        if (m365_user_message_content_div) {
          const m365_user_visible_text = m365_user_message_content_div.innerText.trim();
          if (m365_user_visible_text) {
            conversationMarkdown += `---\n### User\n\n${m365_user_visible_text}\n\n`;
            if (m365_turn_index === 0) {
              filename = m365_user_visible_text.substring(0, 60);
            }
          }
        }
        // Extract copilot response from the content div, excluding toolbar/actions
        const m365_copilot_message_article = m365_single_turn_element.querySelector('.fai-CopilotMessage');
        if (m365_copilot_message_article) {
          const m365_copilot_content_div = m365_copilot_message_article.querySelector('.fai-CopilotMessage__content');
          if (m365_copilot_content_div) {
            // Clone and strip non-content elements for clean text extraction
            const m365_content_clone_for_text_extraction = m365_copilot_content_div.cloneNode(true);
            // Remove reasoning chain-of-thought toggle ("Reasoning completed in N steps")
            const m365_reasoning_chain_of_thought_block = m365_content_clone_for_text_extraction.querySelector('.scc-ChainOfThought');
            if (m365_reasoning_chain_of_thought_block) { m365_reasoning_chain_of_thought_block.remove(); }
            // Remove citation buttons (they duplicate link text already in the response)
            const m365_citation_and_action_buttons = m365_content_clone_for_text_extraction.querySelectorAll('button');
            m365_citation_and_action_buttons.forEach(m365_btn => m365_btn.remove());
            const m365_copilot_response_text = m365_content_clone_for_text_extraction.innerText.trim();
            if (m365_copilot_response_text) {
              conversationMarkdown += `### Assistant\n\n${m365_copilot_response_text}\n\n`;
            }
          }
        }
      });
    }
    filename = (filename || document.title).replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "m365_copilot_chat";
  } else if (hostname === "z.ai" || hostname.endsWith(".z.ai")) {
    siteName = "Z.ai";
    // Z.ai runs an Open WebUI-based frontend: user turns carry class "chat-user" and
    // assistant turns carry "chat-assistant", already interleaved in document order.
    const zai_message_content_elements_in_document_order = document.querySelectorAll(".chat-user, .chat-assistant");
    zai_message_content_elements_in_document_order.forEach(zai_single_message_element => {
      const zai_single_message_is_from_user = zai_single_message_element.classList.contains("chat-user");
      const zai_role_header = zai_single_message_is_from_user ? "### User" : "### Assistant";
      let zai_message_visible_text = zai_single_message_element.innerText || "";
      // Assistant turns are prefixed by a collapsible "Thought Process" reasoning block; strip it so only the answer is exported.
      const zai_thinking_chain_block = zai_single_message_element.querySelector(".thinking-chain-container");
      if (zai_thinking_chain_block) {
        const zai_thinking_chain_text = zai_thinking_chain_block.innerText || "";
        if (zai_thinking_chain_text && zai_message_visible_text.indexOf(zai_thinking_chain_text) === 0) {
          zai_message_visible_text = zai_message_visible_text.slice(zai_thinking_chain_text.length);
        }
      }
      zai_message_visible_text = zai_message_visible_text.trim();
      if (zai_message_visible_text) { conversationMarkdown += `---\n${zai_role_header}\n\n${zai_message_visible_text}\n\n`; }
      if (zai_single_message_is_from_user && !filename) { filename = zai_message_visible_text.substring(0, 60); }
    });
    filename = (filename || document.title).replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "zai_chat";
  } else if (hostname.includes("qwencloud.com")) {
    siteName = "Qwen";
    const qwen_chat_bubble_elements_in_document_order = document.querySelectorAll('.ant-bubble[data-role]');
    qwen_chat_bubble_elements_in_document_order.forEach(qwen_single_bubble_element => {
      const qwen_bubble_role_attribute = qwen_single_bubble_element.getAttribute('data-role');
      const qwen_bubble_content_wrapper = qwen_single_bubble_element.querySelector('.ant-bubble-content');
      if (!qwen_bubble_content_wrapper) { return; }
      // Strip deep-thinking accordion blocks if present (reasoning chain, not final answer)
      const qwen_deep_thinking_accordion_block = qwen_bubble_content_wrapper.querySelector('.ant-accordion-deep-thinking');
      let qwen_message_visible_text = "";
      if (qwen_deep_thinking_accordion_block) {
        const qwen_thinking_block_text = qwen_deep_thinking_accordion_block.innerText || "";
        const qwen_full_content_text = qwen_bubble_content_wrapper.innerText || "";
        if (qwen_thinking_block_text && qwen_full_content_text.indexOf(qwen_thinking_block_text) === 0) {
          qwen_message_visible_text = qwen_full_content_text.slice(qwen_thinking_block_text.length);
        } else {
          qwen_message_visible_text = qwen_full_content_text;
        }
      } else {
        qwen_message_visible_text = qwen_bubble_content_wrapper.innerText || "";
      }
      qwen_message_visible_text = qwen_message_visible_text.trim();
      if (!qwen_message_visible_text) { return; }
      const qwen_role_header = qwen_bubble_role_attribute === "user" ? "### User" : "### Assistant";
      conversationMarkdown += `---\n${qwen_role_header}\n\n${qwen_message_visible_text}\n\n`;
      if (qwen_bubble_role_attribute === "user" && !filename) {
        filename = qwen_message_visible_text.substring(0, 60);
      }
    });
    filename = (filename || document.title).replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "qwen_chat";
  } else if (hostname.includes("web.whatsapp.com")) {
    siteName = "WhatsApp";
    
    // WhatsApp uses lazy loading - DOM is a sliding window through time
    // We scroll to top, then capture messages as we scroll down
    (async () => {
      try {
        const capturedMessages = [];
        const seenKeys = new Set();
        
        // Find the scrollable container that holds messages
        const findScrollContainer = () => {
          const allDivs = Array.from(document.querySelectorAll("div")).filter(d => {
            const style = window.getComputedStyle(d);
            return style.overflowY === "auto" || style.overflowY === "scroll";
          });
          return allDivs.find(d => d.querySelector("[data-pre-plain-text]"));
        };
        
        // Capture all currently visible messages (in DOM order = chronological)
        const captureCurrentMessages = () => {
          const messages = document.querySelectorAll("[data-pre-plain-text]");
          messages.forEach(el => {
            const timestamp = el.getAttribute("data-pre-plain-text") || "";
            // Use .copyable-text for actual message content (avoids link preview text)
            const copyable = el.querySelector(".copyable-text, [class*='copyable-text']");
            const text = (copyable?.innerText || el.innerText || "").trim();
            const parent = el.closest('[class*="message-"]');
            const isOutgoing = parent?.classList.toString().includes("message-out") || false;
            
            // Use timestamp + text snippet as unique key
            const uniqueKey = timestamp + "|||" + text.substring(0, 50);
            if (!seenKeys.has(uniqueKey)) {
              seenKeys.add(uniqueKey);
              capturedMessages.push({ timestamp, text, isOutgoing });
            }
          });
        };
        
        // Show toast notification (auto-dismisses)
        const showToast = (msg, duration) => {
          const toast = document.createElement("div");
          toast.textContent = msg;
          toast.style.cssText = "position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#333;color:#fff;padding:12px 24px;border-radius:8px;z-index:999999;font-family:sans-serif;font-size:14px;";
          document.body.appendChild(toast);
          if (duration) setTimeout(() => toast.remove(), duration);
          return toast;
        };
        
        // Wait for loading to complete (watches scrollHeight changes)
        const waitForLoad = async (container, maxWait) => {
          const start = Date.now();
          let lastHeight = container.scrollHeight;
          while (Date.now() - start < maxWait) {
            await new Promise(r => setTimeout(r, 100));
            if (container.scrollHeight !== lastHeight) {
              lastHeight = container.scrollHeight;
            } else if (Date.now() - start > 300) {
              break; // Stable for 300ms, assume loaded
            }
          }
        };
        
        const scrollContainer = findScrollContainer();
        if (!scrollContainer) {
          alert("Could not find WhatsApp message container. Make sure a chat is open.");
          return;
        }
        
        // Get chat name from selected chat in left sidebar
        const selectedChat = document.querySelector('[aria-selected="true"]');
        const chatName = selectedChat?.innerText?.split("\n")[0] || "WhatsApp_Chat";
        
        const statusToast = showToast("Scrolling to top...");
        
        // Phase 1: Scroll to the very top, loading all older messages
        let lastHeight = 0;
        let stuckCount = 0;
        while (stuckCount < 5) {
          scrollContainer.scrollTop = 0;
          await waitForLoad(scrollContainer, 2000);
          
          if (scrollContainer.scrollHeight === lastHeight) {
            stuckCount++;
          } else {
            lastHeight = scrollContainer.scrollHeight;
            stuckCount = 0;
          }
          
          // If we're at the top and height stopped changing, we're done
          if (scrollContainer.scrollTop === 0 && stuckCount >= 2) break;
        }
        
        captureCurrentMessages();
        
        // Phase 2: Scroll down capturing messages as we go
        const scrollStep = 600;
        const statusUpdateInterval = 50; // Separate variable to avoid %50 URL encoding issue in bookmarklet
        let scrollIterations = 0;
        
        while (scrollIterations < 5000) {
          const currentScrollTop = scrollContainer.scrollTop;
          const maxScroll = scrollContainer.scrollHeight - scrollContainer.clientHeight;
          
          // Update status periodically
          if (scrollIterations % statusUpdateInterval === 0) {
            statusToast.textContent = "Capturing... " + capturedMessages.length + " messages";
          }
          
          // Scroll down
          scrollContainer.scrollTop = Math.min(currentScrollTop + scrollStep, maxScroll);
          
          // Wait for content to load
          await waitForLoad(scrollContainer, 2000);
          
          // Capture newly visible messages
          captureCurrentMessages();
          scrollIterations++;
          
          // Check if we've reached the bottom
          if (scrollContainer.scrollTop >= maxScroll - 10) {
            // Final capture at the bottom
            await new Promise(r => setTimeout(r, 500));
            captureCurrentMessages();
            break;
          }
        }
        
        statusToast.remove();
        
        // Build markdown (messages are already in chronological order from DOM)
        let markdown = "";
        capturedMessages.forEach(msg => {
          // Extract sender name from timestamp format: "[HH:MM, MM/DD/YYYY] Sender Name: "
          let role = "Other";
          if (msg.isOutgoing) {
            role = "You";
          } else {
            const match = msg.timestamp.match(/\]\s*([^:]+):/);
            if (match) {
              role = match[1].trim();
            }
          }
          
          markdown += "---\n### " + role + "\n*" + msg.timestamp.trim() + "*\n\n" + msg.text + "\n\n";
        });
        
        const safeFilename = "whatsapp-" + chatName.replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
        
        // Trigger download
        const fullMarkdown = "[" + siteName + "](" + url + ")\n\n" + markdown;
        const blob = new Blob([fullMarkdown], { type: "text/markdown" });
        const downloadLink = document.createElement("a");
        downloadLink.href = URL.createObjectURL(blob);
        downloadLink.download = safeFilename + ".md";
        downloadLink.click();
        
        showToast("Exported " + capturedMessages.length + " messages from " + chatName, 3000);
      } catch (e) {
        alert("Error exporting WhatsApp chat: " + e.message);
      }
    })();
    return; // Exit early - async handler will complete the download
  } else if (hostname.includes("teams.cloud.microsoft")) {
    siteName = "Microsoft Teams";
    // Teams meeting transcript extraction via SharePoint API.
    // The transcript lives inside a cross-origin SharePoint iframe, so we:
    //   1. Walk the React fiber tree of the xplatIframe to find the SharePoint embed URL
    //   2. Parse the SharePoint host, personal-site path, and recording uniqueId from that URL
    //   3. Use the MSAL-cached SharePoint access token from localStorage
    //   4. Call the SharePoint v2.1 media/transcripts API for the JSON transcript (includes speaker names)
    //   5. Format entries into markdown with speaker attribution and timestamps
    (async () => {
      try {
        const teams_xplat_iframe_element = document.getElementById("xplatIframe");
        if (!teams_xplat_iframe_element) {
          alert("No meeting recap found.\n\nPlease open a meeting with a recording/transcript, then run the bookmarklet again.");
          return;
        }

        // Walk React fiber tree to find the xPlatUrl prop
        const teams_react_fiber_key = Object.keys(teams_xplat_iframe_element).find(k => k.startsWith("__reactFiber") || k.startsWith("__reactInternalInstance"));
        let teams_xplat_embed_url = "";
        if (teams_react_fiber_key) {
          let teams_fiber_node = teams_xplat_iframe_element[teams_react_fiber_key];
          for (let teams_fiber_depth = 0; teams_fiber_depth < 15 && teams_fiber_node; teams_fiber_depth++) {
            if (teams_fiber_node.memoizedProps?.xPlatUrl) {
              teams_xplat_embed_url = teams_fiber_node.memoizedProps.xPlatUrl;
              break;
            }
            teams_fiber_node = teams_fiber_node.return;
          }
        }
        if (!teams_xplat_embed_url) {
          alert("Could not find meeting recording URL.\n\nMake sure you are viewing a meeting recap with a transcript.");
          return;
        }

        console.log(`[Bookmarklet v${VERSION}] Teams: found xPlatUrl, extracting transcript via SharePoint API`);

        // Parse SharePoint host, personal-site path, and uniqueId from the embed URL
        const teams_embed_url_parsed = new URL(teams_xplat_embed_url);
        const teams_sharepoint_origin = teams_embed_url_parsed.origin;
        const teams_personal_site_path_match = teams_embed_url_parsed.pathname.match(/^(\/personal\/[^/]+)/);
        const teams_personal_site_path = teams_personal_site_path_match ? teams_personal_site_path_match[1] : "";
        const teams_recording_unique_id = teams_embed_url_parsed.searchParams.get("uniqueId");

        if (!teams_recording_unique_id || !teams_personal_site_path) {
          alert("Could not parse meeting recording details from the embed URL.");
          return;
        }

        // Find the MSAL-cached access token for this SharePoint host
        const teams_sharepoint_hostname_prefix = teams_embed_url_parsed.hostname.split(".")[0];
        const teams_msal_token_key = Object.keys(localStorage).find(k =>
          k.includes("accesstoken") && k.includes(teams_sharepoint_hostname_prefix + ".sharepoint.com")
        );
        if (!teams_msal_token_key) {
          alert("No SharePoint authentication token found.\n\nPlease make sure you are signed in to Microsoft Teams.");
          return;
        }
        let teams_sharepoint_access_token = "";
        try {
          teams_sharepoint_access_token = JSON.parse(localStorage.getItem(teams_msal_token_key)).secret;
        } catch (teams_token_parse_error) {
          alert("Failed to read SharePoint authentication token.");
          return;
        }
        if (!teams_sharepoint_access_token) {
          alert("SharePoint authentication token is empty or expired.\n\nTry refreshing the Teams page and running again.");
          return;
        }

        const teams_sp_auth_headers = { "Authorization": "Bearer " + teams_sharepoint_access_token };

        // Step 1: Look up the drive ID from the personal site
        const teams_drive_info_response = await fetch(
          teams_sharepoint_origin + teams_personal_site_path + "/_api/v2.1/drive?$select=id",
          { headers: teams_sp_auth_headers, mode: "cors" }
        );
        if (!teams_drive_info_response.ok) {
          throw new Error("Drive lookup failed: " + teams_drive_info_response.status);
        }
        const teams_drive_info_data = await teams_drive_info_response.json();
        const teams_drive_id = teams_drive_info_data.id;

        // Step 2: List available transcripts for this recording
        const teams_transcript_list_response = await fetch(
          teams_sharepoint_origin + "/_api/v2.1/drives/" + teams_drive_id + "/items/" + teams_recording_unique_id + "/media/transcripts",
          { headers: teams_sp_auth_headers, mode: "cors" }
        );
        if (!teams_transcript_list_response.ok) {
          throw new Error("Transcript list failed: " + teams_transcript_list_response.status);
        }
        const teams_transcript_list_data = await teams_transcript_list_response.json();
        const teams_first_transcript = teams_transcript_list_data.value?.[0];
        if (!teams_first_transcript) {
          alert("No transcript found for this meeting recording.");
          return;
        }

        // Step 3: Download the transcript JSON (includes speaker names and timestamps)
        const teams_transcript_content_response = await fetch(
          teams_sharepoint_origin + "/_api/v2.1/drives/" + teams_drive_id + "/items/" + teams_recording_unique_id + "/media/transcripts/" + teams_first_transcript.id + "/content?format=json",
          { headers: teams_sp_auth_headers, mode: "cors" }
        );
        if (!teams_transcript_content_response.ok) {
          throw new Error("Transcript content failed: " + teams_transcript_content_response.status);
        }
        const teams_transcript_json_data = await teams_transcript_content_response.json();
        const teams_transcript_entries = teams_transcript_json_data.entries || [];

        if (teams_transcript_entries.length === 0) {
          alert("Transcript is empty.");
          return;
        }

        console.log(`[Bookmarklet v${VERSION}] Teams: got ${teams_transcript_entries.length} transcript entries from ${[...new Set(teams_transcript_entries.map(e => e.speakerDisplayName))].length} speakers`);

        // Step 4: Format entries into markdown, grouping consecutive same-speaker lines
        let teams_current_speaker_name = "";
        let teams_current_speaker_start_time = "";
        let teams_current_speaker_text_lines = [];
        const teams_format_time_from_offset = (offset_string) => {
          // Convert "00:41:47.8250158" to "41:47"
          const teams_time_parts = offset_string.split(":");
          const teams_hours = parseInt(teams_time_parts[0], 10);
          const teams_minutes = parseInt(teams_time_parts[1], 10);
          const teams_seconds = parseInt(teams_time_parts[2], 10);
          if (teams_hours > 0) {
            return teams_hours + ":" + String(teams_minutes).padStart(2, "0") + ":" + String(teams_seconds).padStart(2, "0");
          }
          return teams_minutes + ":" + String(teams_seconds).padStart(2, "0");
        };
        const teams_flush_current_speaker_block = () => {
          if (teams_current_speaker_text_lines.length > 0) {
            conversationMarkdown += "---\n### " + teams_current_speaker_name + "\n*" + teams_current_speaker_start_time + "*\n\n" + teams_current_speaker_text_lines.join("\n") + "\n\n";
          }
        };
        for (const teams_single_entry of teams_transcript_entries) {
          const teams_entry_speaker = teams_single_entry.speakerDisplayName || "Unknown";
          const teams_entry_text = (teams_single_entry.text || "").trim();
          if (!teams_entry_text) { continue; }
          const teams_entry_start_time = teams_format_time_from_offset(teams_single_entry.startOffset || "00:00:00");
          if (teams_entry_speaker !== teams_current_speaker_name) {
            teams_flush_current_speaker_block();
            teams_current_speaker_name = teams_entry_speaker;
            teams_current_speaker_start_time = teams_entry_start_time;
            teams_current_speaker_text_lines = [teams_entry_text];
          } else {
            teams_current_speaker_text_lines.push(teams_entry_text);
          }
        }
        teams_flush_current_speaker_block();

        if (!conversationMarkdown) {
          alert("No transcript content extracted.");
          return;
        }

        filename = document.title.replace(/^\(\d+\)\s*/, "").replace(/\s*\|\s*Microsoft Teams$/, "").replace(/^Chat\s*\|\s*/, "").replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "teams_transcript";
        const fullMarkdown = `[${siteName}](${url})\n\n${conversationMarkdown}`;
        const blob = new Blob([fullMarkdown], { type: "text/markdown" });
        const downloadLink = document.createElement("a");
        downloadLink.href = URL.createObjectURL(blob);
        downloadLink.download = `${filename}.md`;
        downloadLink.click();
        console.log(`[Bookmarklet v${VERSION}] Teams: downloaded ${teams_transcript_entries.length} entries as ${filename}.md`);
      } catch (teams_extraction_error) {
        console.error(`[Bookmarklet v${VERSION}] Teams extraction failed:`, teams_extraction_error);
        alert("Failed to extract Teams transcript:\n" + teams_extraction_error.message + "\n\nCheck browser console for details.");
      }
    })();
    return;
  } else if (hostname.includes("app.slack.com")) {
    siteName = "Slack Thread";
    // Extracts messages from the thread panel (flexpane) visible on the right side of the Slack UI.
    // The thread panel uses class .p-flexpane--iap1 and contains [data-qa="message_container"] elements.
    // Slack groups consecutive messages from the same sender, showing the sender name only on the first
    // message in each group, so we carry the last known sender forward for messages without one.
    const slack_thread_panel_flexpane_element = document.querySelector('.p-flexpane--iap1');
    if (!slack_thread_panel_flexpane_element) {
      alert("No Slack thread panel found.\n\nPlease open a thread in the right-side panel first, then run the bookmarklet again.");
      return;
    }
    const slack_thread_message_container_elements = slack_thread_panel_flexpane_element.querySelectorAll('[data-qa="message_container"]');
    if (slack_thread_message_container_elements.length === 0) {
      alert("Thread panel is open but contains no messages.");
      return;
    }
    console.log(`[Bookmarklet v${VERSION}] Slack: found ${slack_thread_message_container_elements.length} messages in thread panel`);
    let slack_last_known_sender_name = "";
    for (const slack_single_message_element of slack_thread_message_container_elements) {
      const slack_sender_display_element = slack_single_message_element.querySelector('[data-qa="message_sender"]');
      const slack_sender_display_text = slack_sender_display_element?.textContent?.trim() || "";
      if (slack_sender_display_text) { slack_last_known_sender_name = slack_sender_display_text; }
      const slack_effective_sender_for_this_message = slack_sender_display_text || slack_last_known_sender_name || "Unknown";

      const slack_timestamp_element = slack_single_message_element.querySelector('[class*="c-timestamp"]');
      let slack_message_timestamp_text = slack_timestamp_element?.getAttribute("aria-label") || slack_timestamp_element?.textContent?.trim() || "";
      // Strip ". Open in channel" suffix that Slack appends to thread-message timestamps
      slack_message_timestamp_text = slack_message_timestamp_text.replace(/\.\s*Open in channel$/i, "").trim();

      // Extract message body, preserving code blocks as markdown fenced blocks
      const slack_message_body_blocks_element = slack_single_message_element.querySelector('[class*="c-message_kit__blocks"]');
      if (!slack_message_body_blocks_element) { continue; }

      const slack_body_clone_for_text_extraction = slack_message_body_blocks_element.cloneNode(true);
      const slack_code_block_pre_elements_in_clone = slack_body_clone_for_text_extraction.querySelectorAll('pre');
      for (const slack_pre_element of slack_code_block_pre_elements_in_clone) {
        const slack_code_raw_text = slack_pre_element.textContent || "";
        // Replace the <pre> with a text node containing markdown fenced code
        const slack_fenced_code_replacement = document.createTextNode("\n```\n" + slack_code_raw_text + "\n```\n");
        slack_pre_element.replaceWith(slack_fenced_code_replacement);
      }
      let slack_assembled_message_text = (slack_body_clone_for_text_extraction.innerText || "").trim();
      if (!slack_assembled_message_text) { continue; }

      // Append file attachment names if present
      const slack_file_name_display_elements = slack_single_message_element.querySelectorAll('.c-file_name, [data-qa="file_name"]');
      if (slack_file_name_display_elements.length > 0) {
        const slack_unique_attached_file_names = [...new Set(
          Array.from(slack_file_name_display_elements).map(el => el.textContent?.trim()).filter(Boolean)
        )];
        if (slack_unique_attached_file_names.length > 0) {
          slack_assembled_message_text += "\n\n**Attachments:** " + slack_unique_attached_file_names.join(", ");
        }
      }

      conversationMarkdown += "---\n### " + slack_effective_sender_for_this_message + "\n";
      if (slack_message_timestamp_text) {
        conversationMarkdown += "*" + slack_message_timestamp_text + "*\n\n";
      }
      conversationMarkdown += slack_assembled_message_text + "\n\n";
    }
    // Parse channel name from page title: "channel-name (Channel) - WorkspaceName - N new items - Slack"
    const slack_channel_name_from_page_title = document.title
      .replace(/\s*-\s*\d+\s*new\s*items?\s*/gi, " ")
      .match(/^([^(]+)/)?.[1]?.trim() || "";
    filename = ("slack_thread_" + slack_channel_name_from_page_title)
      .replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "slack_thread";
    console.log(`[Bookmarklet v${VERSION}] Slack: extracted thread from #${slack_channel_name_from_page_title}`);
  } else if (hostname.includes("discord.com") && url.includes("/channels/")) {
    siteName = "Discord";
    console.log(`[Bookmarklet v${VERSION}] Detected Discord channel`);

    // Discord uses lazy loading - the DOM only holds a sliding window of messages.
    // We scroll to the top of the scroller to trigger loading of all older messages,
    // then scroll down capturing each visible batch.  Same approach as the WhatsApp handler.
    (async () => {
      try {
        const discord_captured_messages_in_chronological_order = [];
        const discord_seen_message_dom_ids = new Set();

        // Find the scrollable container that holds messages
        const discord_find_message_scroller_element = () => {
          return document.querySelector('[class*="messagesWrapper"] [class*="scroller"]')
            || document.querySelector('main [class*="scroller"][class*="auto"]');
        };

        // Capture all currently visible messages from the DOM
        const discord_capture_currently_visible_messages = () => {
          const discord_message_list_items = document.querySelectorAll('[id^="chat-messages-"]');
          discord_message_list_items.forEach(discord_single_message_li_element => {
            const discord_message_dom_id = discord_single_message_li_element.id;
            if (discord_seen_message_dom_ids.has(discord_message_dom_id)) { return; }
            discord_seen_message_dom_ids.add(discord_message_dom_id);

            const discord_is_system_message = (discord_single_message_li_element.className || "").includes("systemMessage")
              || !!discord_single_message_li_element.querySelector('[class*="systemMessage"]');

            // Author name: take only the first line from headerText (badges and role tags
            // appear as extra lines via innerText from child elements)
            const discord_header_text_element = discord_single_message_li_element.querySelector('[class*="headerText"]');
            const discord_author_name_text = discord_header_text_element
              ? discord_header_text_element.innerText.trim().split("\n")[0].trim() : "";

            // Timestamp: prefer the machine-readable ISO datetime attribute, fall back to display text.
            // Display timestamps from Discord include decorative prefixes ("-- \n") and brackets ("[\n...\n]")
            // which we strip for clean markdown output.
            const discord_time_element = discord_single_message_li_element.querySelector("time");
            const discord_message_iso_timestamp = discord_time_element ? (discord_time_element.getAttribute("datetime") || "") : "";
            let discord_message_display_timestamp = discord_time_element ? discord_time_element.innerText.trim() : "";
            // Clean up Discord's decorative timestamp formatting
            discord_message_display_timestamp = discord_message_display_timestamp
              .replace(/^\u2014\s*\n?/, "")  // strip leading em-dash + optional newline
              .replace(/^\[\s*\n?/, "").replace(/\n?\s*\]$/, "")  // strip bracket wrapping
              .replace(/\n/g, " ").trim();

            // Message text content
            const discord_message_content_element = discord_single_message_li_element.querySelector('[id^="message-content-"]');
            let discord_message_text = discord_message_content_element ? discord_message_content_element.innerText.trim() : "";
            // System messages include decorative timestamp and CTA text after " -- "; strip it
            if (discord_is_system_message && discord_message_text.includes(" \u2014 ")) {
              discord_message_text = discord_message_text.split(" \u2014 ")[0].replace(/\n/g, " ").trim();
            }

            // Embed text (link previews, rich embeds)
            const discord_embed_elements = discord_single_message_li_element.querySelectorAll('[class*="embedWrapper"]');
            let discord_extras_text = "";
            if (discord_embed_elements.length > 0) {
              const discord_embed_texts = Array.from(discord_embed_elements)
                .map(e => (e.innerText || "").trim()).filter(t => t.length > 0);
              if (discord_embed_texts.length > 0) {
                discord_extras_text += "\n\n**Embed:** " + discord_embed_texts.join("\n");
              }
            }

            // File attachment names
            const discord_attachment_elements = discord_single_message_li_element.querySelectorAll('[class*="attachment"]');
            if (discord_attachment_elements.length > 0) {
              const discord_attachment_names = Array.from(discord_attachment_elements).map(e => {
                const discord_attachment_link = e.querySelector("a");
                return discord_attachment_link ? (discord_attachment_link.textContent.trim() || discord_attachment_link.href) : (e.innerText || "").trim();
              }).filter(t => t.length > 0);
              if (discord_attachment_names.length > 0) {
                discord_extras_text += "\n\n**Attachment:** " + discord_attachment_names.join(", ");
              }
            }

            // Reply context (quoted reply)
            const discord_reply_element = discord_single_message_li_element.querySelector('[class*="repliedMessage"]');
            const discord_reply_preview_text = discord_reply_element ? discord_reply_element.innerText.trim() : "";

            // Extract the numeric snowflake message ID from the DOM id for sorting
            const discord_message_id_parts = discord_message_dom_id.split("-");
            const discord_message_snowflake_id = discord_message_id_parts[discord_message_id_parts.length - 1] || "0";

            discord_captured_messages_in_chronological_order.push({
              snowflakeId: discord_message_snowflake_id,
              author: discord_author_name_text,
              isoTimestamp: discord_message_iso_timestamp,
              displayTimestamp: discord_message_display_timestamp,
              text: discord_message_text,
              extras: discord_extras_text,
              replyPreview: discord_reply_preview_text,
              isSystem: discord_is_system_message
            });
          });
        };

        // Show toast notification (auto-dismisses after duration ms if given)
        const discord_show_status_toast = (msg, duration) => {
          const discord_toast_element = document.createElement("div");
          discord_toast_element.textContent = msg;
          discord_toast_element.style.cssText = "position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#333;color:#fff;padding:12px 24px;border-radius:8px;z-index:999999;font-family:sans-serif;font-size:14px;pointer-events:none;";
          document.body.appendChild(discord_toast_element);
          if (duration) { setTimeout(() => discord_toast_element.remove(), duration); }
          return discord_toast_element;
        };

        // Wait for scrollHeight to stabilize after a scroll (content loaded)
        const discord_wait_for_content_load = async (container, maxWaitMs) => {
          const discord_wait_start_epoch = Date.now();
          let discord_last_seen_scroll_height = container.scrollHeight;
          while (Date.now() - discord_wait_start_epoch < maxWaitMs) {
            await new Promise(r => setTimeout(r, 150));
            if (container.scrollHeight !== discord_last_seen_scroll_height) {
              discord_last_seen_scroll_height = container.scrollHeight;
            } else if (Date.now() - discord_wait_start_epoch > 500) {
              break; // Stable for 500 ms, assume loaded
            }
          }
        };

        const discord_scroller_element = discord_find_message_scroller_element();
        if (!discord_scroller_element) {
          alert("Could not find Discord message scroller.\n\nMake sure a channel with messages is open.");
          return;
        }
        console.log(`[Bookmarklet v${VERSION}] Discord: scroller found, scrollHeight=${discord_scroller_element.scrollHeight}, clientHeight=${discord_scroller_element.clientHeight}`);

        const discord_status_toast = discord_show_status_toast("Scrolling to top to load full history...");

        // Phase 1: Scroll to the very top, triggering lazy-load of older messages
        let discord_last_scroll_height = 0;
        let discord_stuck_at_top_count = 0;
        while (discord_stuck_at_top_count < 5) {
          discord_scroller_element.scrollTop = 0;
          await discord_wait_for_content_load(discord_scroller_element, 3000);

          if (discord_scroller_element.scrollHeight === discord_last_scroll_height) {
            discord_stuck_at_top_count++;
          } else {
            discord_last_scroll_height = discord_scroller_element.scrollHeight;
            discord_stuck_at_top_count = 0;
          }

          if (discord_scroller_element.scrollTop <= 1 && discord_stuck_at_top_count >= 3) { break; }
        }
        console.log(`[Bookmarklet v${VERSION}] Discord: reached top, final scrollHeight=${discord_scroller_element.scrollHeight}`);

        discord_capture_currently_visible_messages();

        // Phase 2: Scroll down in steps, capturing newly visible messages
        const discord_scroll_step_pixels = 800;
        let discord_scroll_iteration_count = 0;
        const discord_status_update_interval = 50;

        while (discord_scroll_iteration_count < 5000) {
          const discord_current_scroll_top = discord_scroller_element.scrollTop;
          const discord_max_scroll_position = discord_scroller_element.scrollHeight - discord_scroller_element.clientHeight;

          if (discord_scroll_iteration_count % discord_status_update_interval === 0) {
            discord_status_toast.textContent = "Capturing... " + discord_captured_messages_in_chronological_order.length + " messages";
          }

          discord_scroller_element.scrollTop = Math.min(discord_current_scroll_top + discord_scroll_step_pixels, discord_max_scroll_position);
          await discord_wait_for_content_load(discord_scroller_element, 2000);

          discord_capture_currently_visible_messages();
          discord_scroll_iteration_count++;

          // Check if we have reached the bottom
          if (discord_scroller_element.scrollTop >= discord_max_scroll_position - 10) {
            await new Promise(r => setTimeout(r, 500));
            discord_capture_currently_visible_messages();
            break;
          }
        }

        discord_status_toast.remove();
        console.log(`[Bookmarklet v${VERSION}] Discord: captured ${discord_captured_messages_in_chronological_order.length} unique messages in ${discord_scroll_iteration_count} scroll steps`);

        // Sort by snowflake ID (chronological order: shorter ID string = older; equal length = lexicographic)
        discord_captured_messages_in_chronological_order.sort((a, b) => {
          if (a.snowflakeId.length !== b.snowflakeId.length) { return a.snowflakeId.length - b.snowflakeId.length; }
          return a.snowflakeId.localeCompare(b.snowflakeId);
        });

        // Build markdown, carrying forward the last known author for continuation messages
        let discord_markdown_output = "";
        let discord_last_known_author_name = "";
        discord_captured_messages_in_chronological_order.forEach(msg => {
          if (msg.isSystem) {
            discord_markdown_output += "---\n*" + (msg.text || "(system event)") + "*\n\n";
            return;
          }

          if (msg.author) { discord_last_known_author_name = msg.author; }
          const discord_effective_author = msg.author || discord_last_known_author_name || "Unknown";

          let discord_message_markdown = "---\n### " + discord_effective_author + "\n";
          if (msg.displayTimestamp) {
            discord_message_markdown += "*" + msg.displayTimestamp + "*\n\n";
          }
          if (msg.replyPreview) {
            discord_message_markdown += "> " + msg.replyPreview.split("\n").join("\n> ") + "\n\n";
          }
          discord_message_markdown += (msg.text || "(no text)") + msg.extras + "\n\n";
          discord_markdown_output += discord_message_markdown;
        });

        if (!discord_markdown_output) {
          alert("No messages found to export.\n\nBookmarklet v" + VERSION + "\nSite: Discord");
          return;
        }

        // Parse channel name from page title: "(NNN) Discord | #channel-name | Server Name"
        const discord_channel_name_from_title = document.title
          .replace(/^\(\d+\)\s*/, "").replace(/^Discord\s*\|\s*#?/i, "").split("|")[0].trim();
        const discord_safe_filename = ("discord_" + discord_channel_name_from_title)
          .replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "discord_chat";

        const fullMarkdown = "[" + siteName + "](" + url + ")\n\n" + discord_markdown_output;
        const blob = new Blob([fullMarkdown], { type: "text/markdown" });
        const downloadLink = document.createElement("a");
        downloadLink.href = URL.createObjectURL(blob);
        downloadLink.download = discord_safe_filename + ".md";
        downloadLink.click();

        discord_show_status_toast("Exported " + discord_captured_messages_in_chronological_order.length + " messages from #" + discord_channel_name_from_title, 3000);
        console.log(`[Bookmarklet v${VERSION}] Discord: downloaded ${discord_captured_messages_in_chronological_order.length} messages as ${discord_safe_filename}.md`);
      } catch (discord_extraction_error) {
        console.error(`[Bookmarklet v${VERSION}] Discord extraction failed:`, discord_extraction_error);
        alert("Error exporting Discord chat:\n" + discord_extraction_error.message + "\n\nCheck browser console for details.");
      }
    })();
    return; // Exit early -- async handler completes the download
  } else if (hostname === "www.youtube.com" || hostname === "youtube.com") {
    siteName = "YouTube";
    // Saves the video transcript: the spoken words only (no timestamps, no non-speech tags such as [Music]).
    //
    // The transcript is read from YouTube's own transcript side panel, which we open by clicking the
    // "Show transcript" button of the video description.  Fetching the transcript directly no longer
    // works (checked Nov 2026):
    //   - the caption track baseUrl (/api/timedtext) answers HTTP 200 with an EMPTY body in every format,
    //     because it now needs a proof-of-origin token that only YouTube's own player code can produce;
    //   - POST /youtubei/v1/get_transcript answers HTTP 400 "Precondition check failed".
    // Clicking the button makes YouTube's own code perform the authenticated request; we then read the DOM.
    //
    // Facts that were checked and are easy to get wrong:
    //   - YouTube shows the transcript in more than one layout, and which one a page gets is YouTube's decision
    //     (session experiment flags such as web_video_companion_modern_transcript, and the video itself), so
    //     every layout seen must keep working.  Checked 11 Nov 2026 on 13 videos with a transcript button that
    //     this bookmarklet then exported word for word (one browser session):
    //       * LEGACY layout: panel target-id "engagement-panel-searchable-transcript"; lines are
    //         ytd-transcript-segment-renderer (words in .segment-text, time in .segment-timestamp).  This is all
    //         that v3.9.0 - v3.10.0 could read.  None of the 13 videos used it that day (so the legacy path could
    //         not be re-checked live), and v3.10.0 alerted "No transcript lines appeared" on all 9 videos it was run against.
    //       * MODERN layout: lines are transcript-segment-view-model.  The words are in span[role="text"]; the
    //         sibling divs .ytwTranscriptSegmentViewModelTimestamp ("0:20") and
    //         .ytwTranscriptSegmentViewModelTimestampA11yLabel ("20 seconds") must NOT be read.  9 of the 13 videos
    //         opened a consolidated "timeline view" panel that has NO target-id attribute at all and also holds
    //         chapter headers (timeline-chapter-view-model: not spoken words, so skipped); the other 4 opened a panel
    //         with target-id "PAmodern_transcript_view".  Where the page's chapters panel was recorded (10 videos), all
    //         6 with chapters got the consolidated panel and all 4 without got PAmodern: a correlation only, and one
    //         session can switch shape between two videos (seen after a single in-page navigation).
    //     So the panel is recognised by what it CONTAINS (an EXPANDED engagement panel holding transcript lines of
    //     a known layout) and never by its target-id; see youtube_known_transcript_line_layouts below.
    //   - Once opened, the legacy page held TWO copies of every transcript line (the EXPANDED panel and a HIDDEN
    //     twin with the same target-id), so reading every ytd-transcript-segment-renderer in the document
    //     would double every sentence.  Only the EXPANDED panel is read.  (The modern layout showed no twin: the
    //     whole-document line count equalled the panel's on all 10 videos surveyed.)
    //   - The "Show transcript" button exists in the DOM even while the description is collapsed, and
    //     clicking it while it is CSS-hidden works, so the description is not expanded first.
    //   - After in-page (SPA) navigation to another video the address bar changes FIRST.  For a few seconds
    //     (about 3 s measured in a background tab) ytd-watch-flexy[video-id] and the still-open MODERN panel
    //     keep showing the PREVIOUS video, stale lines included.  The panel is emptied at the same moment
    //     ytd-watch-flexy[video-id] changes to the new video (both layouts), so the code below first waits until
    //     that attribute equals the video in the address bar; lines that appear after our click then always
    //     belong to the video in the address bar.
    //   - If YouTube starts using a layout that is not in the list below, the wait below times out, the console
    //     gets a line naming the expanded panels and every element whose tag name contains "transcript", and the
    //     user is alerted (no silent wrong output).
    const youtube_video_id_from_address_bar = new URLSearchParams(window.location.search).get("v") || "";
    if (!youtube_video_id_from_address_bar) {
      alert(`No YouTube video found to export\n\nBookmarklet v${VERSION}\nSite: YouTube\nOpen a video page (youtube.com/watch?v=...) and run the bookmarklet again.`);
      return;
    }
    (async () => {
      try {
        const youtube_sleep_for_given_number_of_milliseconds = (youtube_milliseconds_to_sleep) => new Promise((resolve) => { setTimeout(resolve, youtube_milliseconds_to_sleep); });

        // Wait until the page has caught up with the address bar (see the SPA navigation fact above).  Only enforced
        // while ytd-watch-flexy carries a video-id attribute: if YouTube ever removes or renames it, the wait is
        // skipped (the v3.10.0 behaviour) instead of blocking every export.
        const youtube_page_has_switched_to_the_video_in_the_address_bar = () => {
          const youtube_watch_page_element_or_null = document.querySelector("ytd-watch-flexy");
          return !youtube_watch_page_element_or_null || !youtube_watch_page_element_or_null.hasAttribute("video-id")
            || youtube_watch_page_element_or_null.getAttribute("video-id") === youtube_video_id_from_address_bar;
        };
        const youtube_page_switch_wait_deadline_epoch_milliseconds = Date.now() + 15000;
        while (!youtube_page_has_switched_to_the_video_in_the_address_bar() && Date.now() < youtube_page_switch_wait_deadline_epoch_milliseconds) {
          await youtube_sleep_for_given_number_of_milliseconds(150);
        }
        if (!youtube_page_has_switched_to_the_video_in_the_address_bar()) {
          alert(`YouTube is still loading this video\n\nBookmarklet v${VERSION}\nSite: YouTube\nThe page still shows the previous video. Wait a few seconds and run the bookmarklet again.`);
          return;
        }

        // Every transcript line layout seen so far (facts above); to support a new layout, add an entry here.
        // line_css_selector picks one transcript line; words_css_selector picks, inside a line, only the spoken words.
        const youtube_known_transcript_line_layouts = [
          { layout_name: "legacy transcript panel", line_css_selector: "ytd-transcript-segment-renderer", words_css_selector: ".segment-text" },
          { layout_name: "modern transcript view", line_css_selector: "transcript-segment-view-model", words_css_selector: 'span[role="text"]' }
        ];
        const youtube_expanded_engagement_panel_css_selector = 'ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]';
        // Only used to avoid clicking "Show transcript" again while the legacy panel is already open but still loading.
        const youtube_legacy_expanded_transcript_panel_css_selector = 'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"][visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]';
        // The first EXPANDED engagement panel that holds at least one transcript line of a known layout, or null.
        const youtube_find_expanded_panel_holding_transcript_lines_or_null = () => {
          for (const youtube_expanded_panel_element of document.querySelectorAll(youtube_expanded_engagement_panel_css_selector)) {
            for (const youtube_transcript_line_layout of youtube_known_transcript_line_layouts) {
              const youtube_transcript_line_count_in_this_panel = youtube_expanded_panel_element.querySelectorAll(youtube_transcript_line_layout.line_css_selector).length;
              if (youtube_transcript_line_count_in_this_panel > 0) {
                return { panel_element: youtube_expanded_panel_element, line_layout: youtube_transcript_line_layout, line_count: youtube_transcript_line_count_in_this_panel };
              }
            }
          }
          return null;
        };

        // TRUE when the transcript panel was closed before we ran, so we opened it and must close it again.
        let youtube_this_bookmarklet_opened_the_transcript_panel_and_must_close_it_again = false;
        if (!youtube_find_expanded_panel_holding_transcript_lines_or_null() && !document.querySelector(youtube_legacy_expanded_transcript_panel_css_selector)) {
          const youtube_show_transcript_button_element_or_null = document.querySelector("ytd-video-description-transcript-section-renderer button");
          if (!youtube_show_transcript_button_element_or_null) {
            alert(`No transcript available\n\nBookmarklet v${VERSION}\nSite: YouTube\nThis video has no "Show transcript" button in its description.`);
            return;
          }
          youtube_show_transcript_button_element_or_null.click();
          youtube_this_bookmarklet_opened_the_transcript_panel_and_must_close_it_again = true;
        }

        // Poll (at most 15 s) until transcript lines appear in the EXPANDED panel and their count has
        // stopped changing for 0.8 s (YouTube renders the lines in one go, this just guards against a partial render).
        const youtube_transcript_wait_deadline_epoch_milliseconds = Date.now() + 15000;
        let youtube_expanded_transcript_panel_and_line_layout_or_null = null;
        let youtube_transcript_line_count_seen_at_previous_poll = -1;
        let youtube_epoch_milliseconds_when_transcript_line_count_last_changed = Date.now();
        while (Date.now() < youtube_transcript_wait_deadline_epoch_milliseconds) {
          await youtube_sleep_for_given_number_of_milliseconds(150);
          youtube_expanded_transcript_panel_and_line_layout_or_null = youtube_find_expanded_panel_holding_transcript_lines_or_null();
          const youtube_transcript_line_count_seen_at_this_poll = youtube_expanded_transcript_panel_and_line_layout_or_null
            ? youtube_expanded_transcript_panel_and_line_layout_or_null.line_count
            : 0;
          if (youtube_transcript_line_count_seen_at_this_poll !== youtube_transcript_line_count_seen_at_previous_poll) {
            youtube_transcript_line_count_seen_at_previous_poll = youtube_transcript_line_count_seen_at_this_poll;
            youtube_epoch_milliseconds_when_transcript_line_count_last_changed = Date.now();
          }
          if (youtube_transcript_line_count_seen_at_this_poll > 0 && Date.now() - youtube_epoch_milliseconds_when_transcript_line_count_last_changed > 800) { break; }
        }
        if (!youtube_expanded_transcript_panel_and_line_layout_or_null || youtube_transcript_line_count_seen_at_previous_poll < 1) {
          console.log(`[Bookmarklet v${VERSION}] YouTube: transcript panel found=${!!youtube_expanded_transcript_panel_and_line_layout_or_null}, lines=${youtube_transcript_line_count_seen_at_previous_poll}`);
          // Evidence for the next layout change: which engagement panels are expanded, and which elements with
          // "transcript" in their tag name exist at all.  Failure path only.
          const youtube_expanded_engagement_panel_summaries = Array.from(document.querySelectorAll(youtube_expanded_engagement_panel_css_selector)).map((youtube_expanded_panel_element) => {
            const youtube_line_counts_per_known_layout = youtube_known_transcript_line_layouts.map((youtube_transcript_line_layout) => `${youtube_transcript_line_layout.line_css_selector}=${youtube_expanded_panel_element.querySelectorAll(youtube_transcript_line_layout.line_css_selector).length}`);
            return `target-id=${youtube_expanded_panel_element.getAttribute("target-id")} [${youtube_line_counts_per_known_layout.join(", ")}]`;
          });
          const youtube_element_counts_by_tag_name_containing_transcript = {};
          for (const youtube_page_element of document.querySelectorAll("*")) {
            const youtube_lowercase_tag_name_of_page_element = youtube_page_element.tagName.toLowerCase();
            if (youtube_lowercase_tag_name_of_page_element.includes("transcript")) {
              youtube_element_counts_by_tag_name_containing_transcript[youtube_lowercase_tag_name_of_page_element] = (youtube_element_counts_by_tag_name_containing_transcript[youtube_lowercase_tag_name_of_page_element] || 0) + 1;
            }
          }
          console.log(`[Bookmarklet v${VERSION}] YouTube: expanded engagement panels: ${JSON.stringify(youtube_expanded_engagement_panel_summaries)}; elements whose tag name contains "transcript": ${JSON.stringify(youtube_element_counts_by_tag_name_containing_transcript)}`);
          alert(`No transcript lines appeared\n\nBookmarklet v${VERSION}\nSite: YouTube\nThe transcript panel showed no lines within 15 seconds.\nCheck browser console for details.`);
          return;
        }

        // Only the words element of each line is read.  The timestamp (and, in the modern layout, the spoken timestamp
        // label such as "20 seconds") lives in sibling elements that are deliberately not read.
        // Square-bracket tags such as [Music] or [applause] are sounds, not words, so they are dropped.
        const youtube_expanded_transcript_panel_element = youtube_expanded_transcript_panel_and_line_layout_or_null.panel_element;
        const youtube_transcript_line_layout_that_was_read = youtube_expanded_transcript_panel_and_line_layout_or_null.line_layout;
        const youtube_spoken_line_texts_without_timestamps_or_sound_tags = Array.from(
          youtube_expanded_transcript_panel_element.querySelectorAll(`${youtube_transcript_line_layout_that_was_read.line_css_selector} ${youtube_transcript_line_layout_that_was_read.words_css_selector}`)
        ).map((youtube_segment_text_element) => (youtube_segment_text_element.textContent || "").replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim())
          .filter((youtube_line_text) => youtube_line_text.length > 0);

        if (youtube_this_bookmarklet_opened_the_transcript_panel_and_must_close_it_again) {
          // Leave the page as we found it: press the panel's own close (X) button.  Found by element id,
          // not by its English aria-label, so it also works when YouTube is shown in another language.
          // (Checked 11 Nov 2026: #visibility-button button is also the close button of both modern panels.)
          const youtube_transcript_panel_close_button_element_or_null = youtube_expanded_transcript_panel_element.querySelector("#visibility-button button");
          if (youtube_transcript_panel_close_button_element_or_null) { youtube_transcript_panel_close_button_element_or_null.click(); }
        }

        if (youtube_spoken_line_texts_without_timestamps_or_sound_tags.length === 0) {
          alert(`No spoken words in transcript\n\nBookmarklet v${VERSION}\nSite: YouTube\nThe transcript only contains sound tags such as [Music].`);
          return;
        }

        // Transcript lines are short caption-sized fragments, so join them into readable paragraphs:
        // start a new paragraph at the first sentence end after 600 characters, or at 1200 regardless.
        const youtube_transcript_paragraph_texts = [];
        let youtube_paragraph_text_being_built = "";
        for (const youtube_spoken_line_text of youtube_spoken_line_texts_without_timestamps_or_sound_tags) {
          youtube_paragraph_text_being_built += (youtube_paragraph_text_being_built ? " " : "") + youtube_spoken_line_text;
          const youtube_this_line_ends_a_sentence = /[.!?]["')\]]*$/.test(youtube_spoken_line_text);
          if ((youtube_paragraph_text_being_built.length >= 600 && youtube_this_line_ends_a_sentence) || youtube_paragraph_text_being_built.length >= 1200) {
            youtube_transcript_paragraph_texts.push(youtube_paragraph_text_being_built);
            youtube_paragraph_text_being_built = "";
          }
        }
        if (youtube_paragraph_text_being_built) { youtube_transcript_paragraph_texts.push(youtube_paragraph_text_being_built); }

        // Filename from the page title, like the other sites; "(3) " is YouTube's unread-notification count prefix.
        filename = document.title.replace(/^\(\d+\)\s*/, "").replace(/[^\w\d\s]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60)
          || `youtube_transcript_${youtube_video_id_from_address_bar}`;
        // The heading uses the canonical video URL: the address bar may also carry &t=273s, &list=... which are not part of the source.
        const fullMarkdown = `[${siteName}](https://www.youtube.com/watch?v=${youtube_video_id_from_address_bar})\n\n${youtube_transcript_paragraph_texts.join("\n\n")}\n`;
        const blob = new Blob([fullMarkdown], { type: "text/markdown" });
        const downloadLink = document.createElement("a");
        downloadLink.href = URL.createObjectURL(blob);
        downloadLink.download = `${filename}.md`;
        downloadLink.click();
        console.log(`[Bookmarklet v${VERSION}] YouTube: downloaded ${youtube_spoken_line_texts_without_timestamps_or_sound_tags.length} transcript lines (${fullMarkdown.length} characters) of video ${youtube_video_id_from_address_bar} as ${filename}.md, read from the ${youtube_transcript_line_layout_that_was_read.layout_name}`);
      } catch (youtube_transcript_extraction_error) {
        console.error(`[Bookmarklet v${VERSION}] YouTube extraction failed:`, youtube_transcript_extraction_error);
        alert("Failed to extract YouTube transcript:\n" + youtube_transcript_extraction_error.message + "\n\nCheck browser console for details.");
      }
    })();
    return; // Exit early -- async handler completes the download
  } else {
    alert("Unsupported site. Supported: ChatGPT, ChatGPT Dots, Perplexity, DeepSeek, OpenRouter, Claude, Gemini, Google AI Studio, X.com, Grok, Microsoft Copilot, M365 Copilot, WhatsApp, Z.ai, Qwen, Teams, Slack Threads, Discord, YouTube Transcripts");
    return;
  }

  if (!conversationMarkdown) {
    console.log(`[Bookmarklet v${VERSION}] ERROR: No conversation content extracted`);
    console.log(`[Bookmarklet v${VERSION}] Site: ${siteName}, Hostname: ${hostname}`);
    alert(`No conversation found to export\n\nBookmarklet v${VERSION}\nSite detected: ${siteName || 'Unknown'}\nCheck browser console for details.`);
    return;
  }
  
  console.log(`[Bookmarklet v${VERSION}] Successfully extracted ${conversationMarkdown.length} characters`);

  const fullMarkdown = `[${siteName}](${url})\n\n${conversationMarkdown}`;
  const blob = new Blob([fullMarkdown], { type: "text/markdown" });
  const downloadLink = document.createElement("a");
  downloadLink.href = URL.createObjectURL(blob);
  downloadLink.download = `${filename || "chat_export"}.md`;
  downloadLink.click();
  
  console.log(`[Bookmarklet v${VERSION}] Download triggered: ${filename || "chat_export"}.md`);
})();

