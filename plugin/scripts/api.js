// SupaBird REST API client. Docs: https://api.supabird.io/v1/docs
// The key is sent only to the API, never to an upload link, and is never logged.
(function (root) {
  "use strict";

  var API_BASE = "https://api.supabird.io";

  class SupaBirdError extends Error {
    constructor(status, code, message, retryAfter) {
      super(message);
      this.name = "SupaBirdError";
      this.status = status; // 0 when no answer arrived
      this.code = code;
      this.retryAfter = retryAfter;
    }
  }

  var BLOCKED =
    "Could not reach SupaBird (api.supabird.io). Check your internet connection. Your network, browser or " +
    "ONLYOFFICE server settings may also be blocking it.";

  /** Plain-language message for a failed call. */
  function describeError(e) {
    if (!(e instanceof SupaBirdError)) return (e && e.message) || "Something went wrong. Try again.";
    if (e.status === 0 && e.code !== "job_timeout") return BLOCKED;
    switch (e.code) {
      case "plan_required":
        return "SupaBird Pro or a trial is needed. SupaBird is a paid app with a free trial; there is no free plan.";
      case "credits_exhausted":
        return "Your SupaBird credits are used up.";
      case "social_set_required":
        return "Your account has several social sets. Pick one and send again.";
      case "social_set_not_found":
        return "That social set no longer exists. Close the panel, open it again and pick another.";
      case "social_set_paused":
        return "This social set is paused. Reactivate it in SupaBird, or save a draft.";
      case "no_free_slot":
        return "No free posting slot in the next 8 days. Pick a date and time, or save a draft.";
      case "media_expired":
        return "The image upload expired. Send again.";
      case "job_timeout":
        return e.message;
    }
    if (e.status === 401) return "SupaBird rejected this API key. Create a new one in SupaBird under Profile, API & Apps.";
    if (e.status === 402) return describeError(new SupaBirdError(402, "plan_required", ""));
    if (e.status === 429) return "Too many requests. Try again in " + (e.retryAfter || 60) + " seconds.";
    if (e.status === 413) return "This is too large for SupaBird. Use a smaller image or shorter text.";
    if (e.status >= 500) return "SupaBird had a problem. Try again in a moment.";
    return e.message || "SupaBird returned an error (" + e.status + ").";
  }

  class SupaBirdClient {
    constructor(options) {
      var o = options || {};
      this.apiKey = String(o.apiKey || "").trim();
      this.base = o.baseUrl || API_BASE;
      this.fetch = o.fetch || function (url, init) { return root.fetch(url, init); };
      this.sleep = o.sleep || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
      this.pollMs = o.pollMs === undefined ? 2000 : o.pollMs;
      this.timeoutMs = o.timeoutMs || 45000;
      this.onWait = o.onWait || function () {};
    }

    /** One HTTP request. Rejects with status 0 when the network gave no answer. */
    async send(url, init) {
      var controller = new AbortController();
      var timer = setTimeout(function () { controller.abort(); }, this.timeoutMs);
      try {
        var res = await this.fetch(url, Object.assign({ signal: controller.signal }, init));
        return { status: res.status, retryAfter: Number(res.headers.get("Retry-After")) || 0, text: await res.text() };
      } catch (e) {
        throw new SupaBirdError(0, "network", BLOCKED);
      } finally {
        clearTimeout(timer);
      }
    }

    /** One API call. A 429 means nothing was done, so it is retried after Retry-After, at most twice. */
    async call(method, path, body) {
      var headers = { Authorization: "Bearer " + this.apiKey, Accept: "application/json" };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      for (var attempt = 0; ; attempt++) {
        var res = await this.send(this.base + path, {
          method: method,
          headers: headers,
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (res.status === 429 && attempt < 2) {
          var wait = res.retryAfter || 5;
          if (wait <= 65) {
            this.onWait(wait);
            await this.sleep(wait * 1000);
            continue;
          }
        }
        var data = parse(res);
        return res.status === 202 && data.job_id ? this.waitForJob(data.job_id) : data;
      }
    }

    /** A slow call answers 202 with a job: poll it and return what the call would have answered. */
    async waitForJob(jobId) {
      for (var i = 0; i < 60; i++) {
        await this.sleep(this.pollMs);
        var job = await this.call("GET", "/v1/jobs/" + encodeURIComponent(jobId));
        if (job.status !== "completed" && job.status !== "failed") continue;
        var result = job.result || {};
        if (job.status === "completed" && !(job.http_status >= 300)) return result;
        var error = typeof job.error === "object" && job.error ? job.error : {};
        throw new SupaBirdError(
          job.http_status || 422,
          result.error || error.error || "request_failed",
          result.message || error.message || (typeof job.error === "string" && job.error) || "SupaBird could not finish the request.",
        );
      }
      throw new SupaBirdError(0, "job_timeout", "SupaBird is still working on it. Check SupaBird before sending again.");
    }

    me() {
      return this.call("GET", "/v1/me");
    }

    async socialSets() {
      return (await this.call("GET", "/v1/social-sets")).data || [];
    }

    createDraft(body) {
      return this.call("POST", "/v1/drafts", body);
    }

    createPost(body) {
      return this.call("POST", "/v1/posts", body);
    }

    /** Uploads one image and returns its media id once SupaBird reports it ready. */
    async uploadImage(blob, filename) {
      var upload = await this.call("POST", "/v1/media", { type: "image", filename: filename, content_type: blob.type });
      if (!upload.id || !/^https:\/\//.test(upload.upload_url || "")) {
        throw new SupaBirdError(502, "upload_unavailable", "Could not start the image upload. Try again.");
      }
      var form = new FormData();
      form.append("images", blob, filename);
      // The upload link is single-use and needs no key. Without custom headers the browser sends no preflight.
      var res = await this.send(upload.upload_url, { method: "POST", body: form });
      if (res.status < 200 || res.status > 299) {
        throw new SupaBirdError(res.status, "upload_failed", "The image upload failed. Try again.");
      }
      for (var i = 0; i < 30; i++) {
        var media = await this.call("GET", "/v1/media/" + encodeURIComponent(upload.id));
        if (media.status === "ready") return upload.id;
        await this.sleep(this.pollMs);
      }
      throw new SupaBirdError(504, "upload_not_ready", "The image upload did not finish in time. Try again.");
    }
  }

  function parse(res) {
    var data = null;
    try {
      data = res.text ? JSON.parse(res.text) : {};
    } catch (e) {
      data = null;
    }
    if (res.status >= 200 && res.status < 300) {
      if (data) return data;
      throw new SupaBirdError(res.status, "bad_response", "SupaBird sent an answer the plugin could not read.");
    }
    // API errors are {"error": "<code>", "message": "..."}.
    var code = data && typeof data.error === "string" ? data.error : "error";
    throw new SupaBirdError(res.status, code, (data && data.message) || "HTTP " + res.status, res.retryAfter || undefined);
  }

  var exported = { API_BASE: API_BASE, SupaBirdClient: SupaBirdClient, SupaBirdError: SupaBirdError, describeError: describeError };
  if (typeof module !== "undefined" && module.exports) module.exports = exported;
  else root.SupaBirdApi = exported;
})(typeof window !== "undefined" ? window : globalThis);
