// The panel: connects to SupaBird, takes text from the document and sends it.
(function (window, document) {
  "use strict";

  var Api = window.SupaBirdApi;
  var Post = window.SupaBirdPost;
  var KEY_STORE = "supabird-api-key";

  var state = { client: null, sets: [], picture: null, thread: null, busy: false, sent: false };
  var memoryKey = ""; // used when the browser blocks storage

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, attrs) {
    var node = Object.assign(document.createElement(tag), attrs || {});
    node.append.apply(node, Array.prototype.slice.call(arguments, 2));
    return node;
  }

  var store = {
    get: function () {
      try {
        return window.localStorage.getItem(KEY_STORE) || memoryKey;
      } catch (e) {
        return memoryKey;
      }
    },
    set: function (key) {
      memoryKey = key;
      try {
        window.localStorage.setItem(KEY_STORE, key);
        return true;
      } catch (e) {
        return false;
      }
    },
    clear: function () {
      memoryKey = "";
      try {
        window.localStorage.removeItem(KEY_STORE);
      } catch (e) {
        // nothing was stored
      }
    },
  };

  function setStatus(message, kind) {
    var box = $("status");
    box.hidden = !message;
    box.className = kind || "";
    box.textContent = message || "";
    if (message) box.scrollIntoView({ block: "nearest" });
  }

  // ---- The editor ----

  // The editor runs one command at a time, so reads wait for each other.
  var queue = Promise.resolve();
  function editor(run) {
    var next = queue.then(function () {
      return new Promise(run);
    });
    queue = next.catch(function () {});
    return next;
  }

  function selectedText() {
    return editor(function (done) {
      window.Asc.plugin.executeMethod(
        "GetSelectedText",
        [{ Numbering: true, Math: false, ParaSeparator: "\n\n", NewLineSeparator: "\n", TableCellSeparator: " ", TableRowSeparator: "\n", TabSymbol: " " }],
        done,
      );
    });
  }

  function documentInfo() {
    return editor(function (done) {
      // This function runs inside the editor: it can use nothing from this file.
      window.Asc.plugin.callCommand(
        function () {
          var doc = Api.GetDocument();
          return {
            text: doc.GetText({ Numbering: true, ParaSeparator: "\n\n", NewLineSeparator: "\n", TableCellSeparator: " ", TableRowSeparator: "\n", TabSymbol: " " }),
            drawings: doc.GetSelectedDrawings ? doc.GetSelectedDrawings().length : 0,
          };
        },
        false,
        false,
        done,
      );
    });
  }

  function selectedPicture() {
    return editor(function (done) {
      window.Asc.plugin.executeMethod("GetImageDataFromSelection", [], done);
    });
  }

  /**
   * Takes the selected text, or the whole document when nothing is selected. A clicked picture is attached,
   * and text already in the panel then stays.
   */
  async function loadFromDocument() {
    if (state.busy) return;
    try {
      var selection = Post.cleanText(await selectedText());
      var info = (await documentInfo()) || { text: "", drawings: 0 };
      var clickedPicture = !selection && info.drawings > 0;
      state.sent = false;
      if (clickedPicture) {
        var data = await selectedPicture();
        var blob = data && Post.imageBlob(data.src);
        setPicture(blob ? { blob: blob, src: data.src } : null);
        if (!blob) setStatus("That picture can't be attached. SupaBird takes images under 15 MB.", "error");
        if (Post.postTexts(readForm()).length) return render();
      }
      var text = selection || Post.cleanText(info.text);
      $("source").textContent = selection ? "Selected text" : "Whole document";
      state.thread = null;
      $("text").value = text;
      render();
    } catch (e) {
      setStatus("Could not read the document: " + ((e && e.message) || e), "error");
    }
  }

  function setPicture(picture) {
    state.picture = picture;
    $("picture").hidden = !picture;
    $("attach").checked = true;
    if (picture) $("preview").src = picture.src;
    else $("preview").removeAttribute("src");
  }

  // ---- Connection ----

  function showSetup(message) {
    state.client = null;
    $("setup").hidden = false;
    $("compose").hidden = true;
    $("account").hidden = true;
    $("disconnect").hidden = !store.get();
    $("key").placeholder = store.get() ? "Saved key. Press the button to try again" : "sb_live_...";
    setStatus(message, message ? "error" : "");
  }

  async function connect(key) {
    var client = new Api.SupaBirdClient({
      apiKey: key,
      onWait: function (seconds) {
        setStatus("SupaBird asked to slow down. Waiting " + seconds + " seconds.");
      },
    });
    var me = await client.me();
    var sets = await client.socialSets();
    state.client = client;
    state.sets = sets;
    var name = me.name || (me.x_username ? "@" + me.x_username : "your account");
    var handle = me.name && me.x_username ? " (@" + me.x_username + ")" : "";
    $("account").textContent = "Connected as " + name + handle;
    $("account").hidden = false;
    $("disconnect").hidden = false;
    $("setup").hidden = true;
    $("compose").hidden = false;
    renderSets();
  }

  async function onConnect() {
    var key = $("key").value.trim() || store.get();
    if (!key) return setStatus("Paste your SupaBird API key first.", "error");
    if (/[^\x21-\x7e]/.test(key)) return setStatus("That does not look like an API key. Copy it again.", "error");
    $("connect").disabled = true;
    setStatus("Testing the connection");
    try {
      await connect(key);
      var saved = store.set(key);
      $("key").value = "";
      setStatus(saved ? "" : "Your browser blocks storage here, so the key is kept only until the panel closes.", "");
      await loadFromDocument();
    } catch (e) {
      showSetup(Api.describeError(e));
    } finally {
      $("connect").disabled = false;
    }
  }

  function disconnect() {
    store.clear();
    state.sets = [];
    state.thread = null;
    $("text").value = "";
    $("key").value = "";
    setPicture(null);
    showSetup();
    setStatus("Disconnected. The API key was removed from this browser.", "ok");
  }

  // ---- Form ----

  function currentSet() {
    return state.sets.find(function (s) { return s.id === $("set").value; });
  }

  function renderSets() {
    state.sent = false;
    $("set").replaceChildren.apply($("set"), state.sets.map(function (s) {
      return el("option", { value: s.id, textContent: s.can_post === false ? s.name + " (paused)" : s.name });
    }));
    var preferred = state.sets.find(function (s) { return s.is_default; }) || state.sets[0];
    if (preferred) $("set").value = preferred.id;
    renderNetworks();
  }

  function renderNetworks() {
    var boxes = Post.postableSocials(currentSet()).map(function (s) {
      var input = el("input", { type: "checkbox", value: s.network, checked: !!s.on_for_new_posts && !s.needs_reconnect });
      input.disabled = !!s.needs_reconnect;
      input.dataset.stale = s.needs_reconnect ? "1" : "";
      var handle = s.username ? " @" + s.username : s.name ? " " + s.name : "";
      var note = s.needs_reconnect ? " (reconnect it in SupaBird)" : "";
      return el("label", { className: "choice" }, input, " " + Post.NETWORKS[s.network].label + handle + note);
    });
    if (!boxes.length) {
      boxes = [el("p", { className: "muted", textContent: "No accounts connected in this set. Connect one in SupaBird." })];
    }
    $("networks").replaceChildren.apply($("networks"), boxes);
    render();
  }

  function pictureToSend() {
    return state.picture && $("attach").checked ? state.picture.blob : null;
  }

  function readForm() {
    return {
      text: $("text").value,
      thread: state.thread,
      socialSetId: $("set").value,
      networks: Array.prototype.map.call($("networks").querySelectorAll("input:checked"), function (i) { return i.value; }),
      mode: document.querySelector('input[name="mode"]:checked').value,
      time: $("time").value,
      hasImage: !!pictureToSend(),
    };
  }

  function countLabel(text, limit, network) {
    return Post.textLength(Post.cleanText(text), network) + " / " + limit;
  }

  // A thread's boxes are as tall as their text.
  function fit(area) {
    if (!area.offsetParent) return;
    area.style.height = "auto";
    area.style.height = area.scrollHeight + area.offsetHeight - area.clientHeight + "px";
  }

  /** Anything the user changes makes it a new post, which may be sent. */
  function edited() {
    state.sent = false;
    render();
  }

  /** Everything that follows from the form. Does not rebuild the thread's text boxes. */
  function render() {
    var form = readForm();
    var tight = Post.tightest(form.networks);
    $("single").hidden = !!state.thread;
    $("thread").hidden = !state.thread;
    $("count").textContent = countLabel(form.text, tight.limit, tight.network);
    $("split").hidden = Post.textLength(Post.cleanText(form.text), tight.network) <= tight.limit;
    Array.prototype.forEach.call(state.thread ? $("parts").children : [], function (item, i) {
      var count = item.querySelector(".count");
      count.textContent = countLabel(state.thread[i], tight.limit, tight.network);
      count.classList.toggle("over", Post.textLength(Post.cleanText(state.thread[i]), tight.network) > tight.limit);
    });
    $("time").hidden = form.mode !== "time";
    var notes = Post.lengthNotes(form);
    $("notes").textContent = notes.join("\n");
    var problem = Post.formProblem(form);
    $("problem").textContent = problem;
    $("send").disabled = state.busy || state.sent || !!problem;
    Array.prototype.forEach.call($("parts").querySelectorAll("textarea"), fit);
    $("send").textContent = { draft: "Save draft", next: "Add to next free slot", time: "Schedule" }[form.mode];
  }

  function renderThread() {
    var items = state.thread.map(function (text, i) {
      var area = el("textarea", { className: "form-control", rows: 2, value: text });
      area.setAttribute("aria-label", "Post " + (i + 1));
      area.oninput = function () { state.thread[i] = area.value; };
      var remove = el("button", { type: "button", className: "link", textContent: "Remove" });
      remove.onclick = function () {
        state.thread.splice(i, 1);
        state.sent = false;
        if (!state.thread.length) return join();
        renderThread();
      };
      return el("li", {}, area, el("div", { className: "row" }, remove, el("span", { className: "count muted" })));
    });
    $("parts").replaceChildren.apply($("parts"), items);
    render();
  }

  function split() {
    var form = readForm();
    var tight = Post.tightest(form.networks);
    state.thread = Post.splitThread(form.text, tight.limit, tight.network);
    state.sent = false;
    renderThread();
  }

  function join() {
    $("text").value = Post.cleanText(state.thread.join("\n\n"));
    state.thread = null;
    edited();
  }

  function lock(busy) {
    state.busy = busy;
    Array.prototype.forEach.call($("compose").querySelectorAll("button, input, select, textarea"), function (node) {
      node.disabled = busy || node.dataset.stale === "1";
    });
    $("disconnect").disabled = busy;
    render();
  }

  async function onSend() {
    var form = readForm();
    if (state.busy || state.sent || Post.formProblem(form)) return;
    var picture = pictureToSend();
    lock(true);
    var sending = false;
    try {
      var result = await Post.submit(state.client, form, picture, function (step) {
        sending = step === "Saving the draft" || step === "Scheduling";
        setStatus(step);
      });
      var done = result.draft
        ? "Draft saved in SupaBird."
        : "Scheduled" + (result.scheduledAt ? " for " + new Date(result.scheduledAt).toLocaleString() : "") + ".";
      state.sent = true;
      // The next send is a draft again unless a time is picked anew.
      document.querySelector('input[value="draft"]').checked = true;
      lock(false);
      setStatus([done].concat(result.notes).join("\n"), "ok");
      $("status").append("\n", el("a", { href: "https://x.supabird.io", target: "_blank", rel: "noopener noreferrer", textContent: "Open SupaBird" }));
      $("status").scrollIntoView({ block: "nearest" });
    } catch (e) {
      // If the last request got no usable answer, it may still have gone through.
      var unsure = sending && (!e.status || e.status >= 500);
      lock(false);
      setStatus(Api.describeError(e) + (unsure ? "\nCheck SupaBird before sending again, so you don\u2019t get it twice." : ""), "error");
    }
  }

  // ---- Theme ----

  function applyTheme(theme) {
    if (!theme) return;
    var root = document.documentElement;
    root.dataset.theme = theme.type === "dark" || /dark/.test(theme.name || "") ? "dark" : "light";
    var colors = {
      "--bg": theme["background-toolbar"] || theme["background-normal"],
      "--field": theme["background-normal"],
      "--text": theme["text-normal"],
      "--border": theme["border-regular-control"],
    };
    Object.keys(colors).forEach(function (name) {
      if (colors[name]) root.style.setProperty(name, colors[name]);
    });
  }

  // ---- Start ----

  var started = false;
  window.Asc.plugin.init = async function () {
    if (started) return;
    started = true;
    applyTheme(window.Asc.plugin.theme || (window.Asc.plugin.info && window.Asc.plugin.info.theme));
    $("connect").onclick = onConnect;
    $("key").onkeydown = function (e) { if (e.key === "Enter") onConnect(); };
    $("disconnect").onclick = disconnect;
    $("reload").onclick = function () { setStatus(""); loadFromDocument(); };
    $("split").onclick = split;
    $("join").onclick = join;
    $("send").onclick = onSend;
    $("set").onchange = renderNetworks;
    $("compose").addEventListener("input", edited);
    $("compose").addEventListener("change", edited);
    if (!store.get()) return showSetup();
    setStatus("Connecting");
    try {
      await connect(store.get());
      setStatus("");
      await loadFromDocument();
    } catch (e) {
      showSetup(Api.describeError(e));
    }
  };

  window.Asc.plugin.onThemeChanged = function (theme) {
    if (window.Asc.plugin.onThemeChangedBase) window.Asc.plugin.onThemeChangedBase(theme);
    applyTheme(theme);
  };

  window.Asc.plugin.button = function () {
    this.executeCommand("close", "");
  };
})(window, document);
