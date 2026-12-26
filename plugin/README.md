# SupaBird for ONLYOFFICE

Turn text from a document into a social media draft or scheduled post in [SupaBird](https://supabird.io).

SupaBird is a paid app with a free trial; there is no free plan. Nothing is sold inside the plugin.

## What it does

- Takes the text you selected, or the whole document when nothing is selected, and lets you edit it first.
- Splits long text into a thread, breaking between paragraphs and sentences where it can.
- Picks the social set and the networks connected to it: X, LinkedIn, Threads, Bluesky, Instagram, TikTok and Facebook Pages.
- **Save as draft** (the default), **Next free slot**, or a date and time.
- Attaches one picture: click the picture in the document and press **Reload from document**.

It works in the document editor, ONLYOFFICE 8.3.0 or later (tested on 10.0.0). The interface is in English.

## Set up

1. In SupaBird, open **Profile**, then **API & Apps**, and create an API key.
2. In the editor, open the **Plugins** tab and press **SupaBird**.
3. Paste the key and press **Test connection and save**. The panel shows the account name.

## Limits

- Pictures inside selected text are left out. Only the one picture you click is attached, as a PNG under 15 MB.
- Text formatting (bold, colours, fonts) is not carried over.
- TikTok posts can be saved as drafts only; schedule them in SupaBird.
- Instagram posts need a picture to be scheduled.

## Your data

SupaBird is an outside online service. The plugin talks only to `api.supabird.io`:

- when you connect or open the panel, your API key, to read your account name and social sets;
- when you press the send button, the text, the attached picture, and the chosen social set, networks and time.

There is no analytics or tracking. The API key is kept in the browser's local storage for the address the plugin is
served from (other plugins served from the same address can read that storage). **Disconnect** removes it, and you can
revoke the key in SupaBird at any time.

[Privacy policy](https://supabird.io/privacy) · [Terms](https://supabird.io/terms) · Support: farid@supabird.io

If your network or ONLYOFFICE server blocks `api.supabird.io`, the plugin says it could not reach SupaBird.

## License

MIT, see [LICENSE](LICENSE). The SupaBird name and logo belong to SupaBird.
