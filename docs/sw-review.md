# Kiswahili strings: lines for a native speaker to check

File: `app/i18n/sw.json` (English in `app/i18n/en.json`, same keys).
Style aimed for: plain, church-friendly Kiswahili that a Kenyan church volunteer understands at a glance.
Please mark each line **OK** or write a better wording. Keep button words short (they sit on small buttons).

## Word choices used everywhere (please confirm first)
| English | Kiswahili used | Why it is doubtful |
|---|---|---|
| Stream / online output | **mtandaoni**, "kurusha mtandaoni" | *Matangazo* would be natural for broadcast, but we use *matangazo* for church notices. Is "kurusha mtandaoni" clear, or do operators just say "stream"/"live"? |
| Notices | **matangazo** (tangazo = one) | Normal church word; it clashes with "broadcast", see above. |
| Projector | **projekta** | Loanword. Any better word in use? |
| Slide | **slaidi** | Loanword. |
| Preview | **hakikisho** | Technical; operators may not know it. Alternative: "Inayofuata". |
| Countdown | **saa ya kuhesabu** | Literal; maybe "muda uliobaki"? |
| Ticker / message line | **mstari wa ujumbe** | |
| Logo | **nembo** | |
| Stream key | **ufunguo wa stream** | Mixed language on purpose; operators copy the English word from YouTube/Facebook. |

## Lines to check
| Key | English | Kiswahili | Question |
|---|---|---|---|
| monitor.preview | Next up (preview) | Inayofuata (hakikisho) | Clear enough? |
| monitor.stream | On the stream | Mtandaoni (stream) | |
| transport.prev / next | ◀ Previous / Next ▶ | ◀ Nyuma / Mbele ▶ | "Iliyotangulia / Inayofuata" is more exact but long. |
| transport.blackProjector | Black out projector | Projekta iwe nyeusi | Must not sound like "switch the projector off" (*zima projekta*). |
| transport.blackStream | Black out stream | Mtandaoni iwe nyeusi | Grammar: "Skrini ya mtandaoni iwe nyeusi" is longer but more correct? |
| transport.clearAll | Clear everything | Ondoa vyote | Emergency button. Must not sound like "delete everything" (*futa*), because nothing is deleted. |
| slides.clearList | Clear list | Safisha orodha | |
| live.title | Go live | Rusha mtandaoni | |
| live.startStream | Start stream | Anza kurusha mtandaoni | |
| live.refresh | Refresh | Onyesha upya | Or "Tafuta tena"? |
| overlay.title | Words on top: ticker, countdown, logo | Maneno juu ya picha: ujumbe, saa ya kuhesabu, nembo | |
| overlay.posBottomStatic | Fixed at bottom | Umetulia chini | "Umesimama chini"? |
| overlay.testPattern | Test pattern | Picha ya majaribio | |
| notices.title | Notices loop | Matangazo yanayozunguka | |
| notices.everyBefore + everyAfter | Every [12] seconds | Kila baada ya [12] sekunde | Number sits between the two parts. Natural order may be "Kila sekunde 12"; if so put "Kila sekunde" before and leave after empty (app code must allow an empty part). |
| camera.hint | With “Off” the camera is never opened… | Ukichagua “Zima”, kamera haitafunguliwa kamwe… | Must match the word on the camera list (camera.off = "Zima"). |
| projector.title | Projector and monitors | Projekta na skrini | |
| shortcuts.title | Keyboard shortcuts | Njia za mkato za kibodi | |
| songDialog.wordsPlaceholder | Verse 1 … Chorus … | Ubeti 1 … Kiitikio … | **Needs a code check too:** does the song parser understand "Ubeti 2" as a part name? If not, keep "Verse" here. |
| songDialog.hint | Leave a blank line between parts… | Acha mstari mtupu kati ya sehemu… | Same "Ubeti" question. |
| live.stopStream, live.stopRecording, notices.stop, camera.off, songDialog.editTitle | (inferred) | | Not in index.html; guessed from the hints. Confirm they exist in the app. |

## Not translated on purpose
`Enter`, `B`, `F9`, `rtmps://…`, and "John 3:16" inside the Bible search example (people type both forms).
