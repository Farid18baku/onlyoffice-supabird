// Rules for the post itself: text clean-up, thread splitting, form checks and the request body.
// No window or editor here, so all of it is unit tested.
(function (root) {
  "use strict";

  var MAX_THREAD = 25;
  var MAX_TEXT = 25000;
  var MAX_IMAGE_BYTES = 15 * 1024 * 1024;

  var NETWORKS = {
    x: { label: "X", limit: 280 },
    linkedin: { label: "LinkedIn", limit: 3000 },
    threads: { label: "Threads", limit: 500 },
    bluesky: { label: "Bluesky", limit: 300 },
    instagram: { label: "Instagram", limit: 2200 },
    tiktok: { label: "TikTok", limit: 2200 },
    facebook: { label: "Facebook Page", limit: 63206 },
  };

  /** Editor text to post text: one blank line between paragraphs, no control characters. */
  function cleanText(text) {
    return String(text || "")
      .replace(/\r\n?|\u2028|\u2029|\u000b/g, "\n")
      .replace(/\u00a0/g, " ")
      .replace(/[\u0000-\u0008\u000c\u000e-\u001f\u200b\ufeff]/g, "")
      .replace(/[ \t]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  /** How long a network counts the text. X counts links as 23 and wide characters (CJK, emoji) as 2. */
  function textLength(text, network) {
    if (network !== "x") return Array.from(text).length;
    var links = 0;
    var rest = text.replace(/https?:\/\/\S+/g, function () {
      links += 23;
      return "";
    });
    return Array.from(rest.normalize("NFC")).reduce(function (sum, ch) {
      var c = ch.codePointAt(0);
      var narrow = c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247);
      return sum + (narrow ? 1 : 2);
    }, links);
  }

  /** The strictest limit among the picked networks, and the network it belongs to. */
  function tightest(networks) {
    var best = null;
    networks.forEach(function (id) {
      if (NETWORKS[id] && (!best || NETWORKS[id].limit < NETWORKS[best].limit)) best = id;
    });
    return { network: best || "x", limit: NETWORKS[best || "x"].limit };
  }

  /**
   * Splits long text into posts of at most `limit`, breaking between paragraphs where it can,
   * then between sentences, then between words, and inside a word only when one is too long.
   */
  function splitThread(text, limit, network) {
    var fits = function (s) { return textLength(s, network) <= limit; };
    var posts = [];
    var current = "";
    function push(piece, joiner) {
      var joined = current ? current + joiner + piece : piece;
      if (fits(joined)) {
        current = joined;
        return;
      }
      if (current) posts.push(current);
      current = piece;
    }
    cleanText(text).split("\n\n").forEach(function (paragraph) {
      if (!paragraph) return;
      if (fits(paragraph)) return push(paragraph, "\n\n");
      var sentences = paragraph.match(/[^.!?…\n]*(?:[.!?…]+["')\]]*(?=\s|$)|\n|$)|[^.!?…\n]*[.!?…]+/g) || [paragraph];
      var first = true;
      sentences.map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (sentence) {
        var joiner = first ? "\n\n" : " ";
        first = false;
        if (fits(sentence)) return push(sentence, joiner);
        sentence.split(/\s+/).forEach(function (word, i) {
          if (fits(word)) return push(word, i ? " " : joiner);
          var part = "";
          Array.from(word).forEach(function (ch) {
            if (!fits(part + ch)) {
              push(part, " ");
              part = "";
            }
            part += ch;
          });
          if (part) push(part, " ");
        });
      });
    });
    if (current) posts.push(current);
    return posts;
  }

  /** The accounts of a social set that the API can post to. */
  function postableSocials(set) {
    return ((set && set.socials) || []).filter(function (s) {
      return NETWORKS[s.network] && s.api_can_post !== false;
    });
  }

  function postTexts(form) {
    var texts = form.thread ? form.thread : [form.text];
    return texts.map(function (t) { return cleanText(t); }).filter(Boolean);
  }

  /** Why the form can't be sent yet, or "" when it can. */
  function formProblem(form, now) {
    var at;
    now = now || Date.now();
    var texts = postTexts(form);
    if (!form.socialSetId) return "Pick a social set.";
    if (!form.networks.length) return "Pick at least one network.";
    if (!texts.length) return "Write some text, or load it from the document.";
    if (texts.length > MAX_THREAD) {
      return "A thread holds up to " + MAX_THREAD + " posts, this one has " + texts.length + ". Shorten the text.";
    }
    if (texts.some(function (t) { return Array.from(t).length > MAX_TEXT; })) {
      return "A post holds up to 25,000 characters. Split it into a thread or shorten it.";
    }
    if (form.mode === "draft") return "";
    if (form.networks.indexOf("tiktok") >= 0) {
      return "TikTok needs its own settings. Save a draft and schedule it in SupaBird, or untick TikTok.";
    }
    if (form.networks.indexOf("instagram") >= 0 && !form.hasImage) {
      return "Instagram needs an image. Attach one, save a draft, or untick Instagram.";
    }
    if (form.mode === "time") {
      at = Date.parse(form.time);
      if (isNaN(at)) return "Pick a date and time.";
      if (at <= now) return "Pick a time in the future.";
      if (at > now + 365 * 24 * 3600 * 1000) return "Pick a time within a year.";
    }
    return "";
  }

  /** Notes about length: shown, but they don't block, since some accounts may post longer. */
  function lengthNotes(form) {
    var texts = postTexts(form);
    return form.networks.filter(function (id) {
      return texts.some(function (t) { return textLength(t, id) > NETWORKS[id].limit; });
    }).map(function (id) {
      return NETWORKS[id].label + ": over " + NETWORKS[id].limit.toLocaleString("en-US") + " characters.";
    });
  }

  /** The endpoint ("draft" or not) and JSON body. There is no "post now". */
  function buildRequest(form, mediaId) {
    var texts = postTexts(form);
    var body = { networks: form.networks.slice(), social_set: form.socialSetId };
    if (texts.length > 1) body.thread = texts;
    else body.text = texts[0];
    if (mediaId) body.media_ids = [mediaId];
    if (form.mode === "draft") return { draft: true, body: body };
    if (form.mode === "next") body.next_slot = true;
    else if (form.mode === "time") body.scheduled_at = new Date(form.time).toISOString();
    else throw new Error("Unknown send option.");
    return { draft: false, body: body };
  }

  /** Lines about networks that were skipped or warned about. */
  function resultNotes(result) {
    var cross = result.cross_post || {};
    return [].concat(result.warnings || [], cross.skipped || [], cross.warnings || []).map(function (w) {
      if (typeof w === "string") return w;
      var name = NETWORKS[w.network] ? NETWORKS[w.network].label : w.network;
      return name + ": " + (w.reason || w.message);
    });
  }

  /** A data: URL from the editor to a Blob, or null when it is not a picture SupaBird takes. */
  function imageBlob(dataUrl) {
    var match = /^data:(image\/(?:png|jpeg|gif|webp));base64,(.+)$/.exec(String(dataUrl || ""));
    if (!match) return null;
    var binary = atob(match[2]);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.length <= MAX_IMAGE_BYTES ? new Blob([bytes], { type: match[1] }) : null;
  }

  /** Uploads the image if there is one, then saves a draft or schedules. */
  async function submit(client, form, image, onProgress) {
    var step = onProgress || function () {};
    var problem = formProblem(form);
    if (problem) throw new Error(problem);
    var mediaId = null;
    if (image) {
      step("Uploading the image");
      mediaId = await client.uploadImage(image, image.type === "image/jpeg" ? "image.jpg" : "image." + image.type.slice(6));
    }
    var request = buildRequest(form, mediaId);
    step(request.draft ? "Saving the draft" : "Scheduling");
    var result = request.draft ? await client.createDraft(request.body) : await client.createPost(request.body);
    return { draft: request.draft, id: result.id, scheduledAt: result.scheduled_at || null, notes: resultNotes(result) };
  }

  var exported = {
    NETWORKS: NETWORKS,
    MAX_THREAD: MAX_THREAD,
    cleanText: cleanText,
    textLength: textLength,
    tightest: tightest,
    splitThread: splitThread,
    postableSocials: postableSocials,
    postTexts: postTexts,
    formProblem: formProblem,
    lengthNotes: lengthNotes,
    buildRequest: buildRequest,
    resultNotes: resultNotes,
    imageBlob: imageBlob,
    submit: submit,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = exported;
  else root.SupaBirdPost = exported;
})(typeof window !== "undefined" ? window : globalThis);
