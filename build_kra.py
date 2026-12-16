# Pack the Lead Qualification KRA pivot.
#
# Replicates the Zoho Analytics view "Lead Qualification KRA's":
#   rows    : AM Date (month) > Lead Qualified POC
#   columns : Summary, then one group per Lead Source Classification
#   measures: LeadID (count), Qualified, Qualification %
#
# Scope, matching the Zoho view:
#   * only leads that have a Lead Qualified POC assigned
#   * created between Jun 2026 and Oct 2026
#   * Qualified == Qualification_Status is exactly "Qualified"
#
# NOTE ON "AM DATE". The real view groups by an AM-pipeline timestamp that is
# not in our extract - it is set when the AM team qualifies the lead, so it
# lags creation. We group by Created_Time instead, as agreed. Totals land close
# (VO: 7,420 here vs 7,569 in Zoho) but the month-by-month split differs:
# ours rises toward September, Zoho's declines, because of that lag.
import csv, json, sys, collections, datetime

SRC = sys.argv[1] if len(sys.argv) > 1 else 'leads_raw.csv'
OUT = sys.argv[2] if len(sys.argv) > 2 else 'kra.json'
# The reporting window, both ends following the calendar rather than pinned,
# so it rolls forward on its own each month. A hardcoded end month silently
# drops the current month's leads from every table on the page; a hardcoded
# start leaves the "Last N months" default short of data as time passes.
#
# WINDOW is one more than the page's default of 6, so there is always a
# month of history to step back into beyond the default view. EARLIEST is
# where the Zoho export itself begins - asking for anything before it would
# put empty months in every picker.
WINDOW = 7
EARLIEST = '2026-06'
_t = datetime.date.today()
_y, _m = _t.year, _t.month
for _ in range(WINDOW - 1):
    _m -= 1
    if _m == 0:
        _y, _m = _y - 1, 12
FROM = max('%04d-%02d' % (_y, _m), EARLIEST)
TO = _t.strftime('%Y-%m')

# 43 raw Lead_Source values collapse to the 8 classifications the view uses.
# Anything unrecognised falls to Others rather than being dropped.
CLASS = [
    ('Paid',     {'google', 'meta ads', 'meta', 'fb', 'facebook', 'ig',
                  'instagram ads', 'google ads'}),
    ('Website',  {'website', 'websitevisit', 'website visit', 'web',
                  'website chat', 'chatbot_web'}),
    ('Inbound',  {'call'}),
    ('Blog',     {'blog', 'blogwebsite', 'linkedinpulse', 'digest.myhq.in',
                  'inshorts'}),
    ('Referral', {'referral', 'ca referral lead', 'referral (wework)'}),
    ('App',      {'mobile app', 'mobileapp', 'app download'}),
    ('Social',   {'social', 'socialmedia', 'org_social', 'linkedin',
                  'instagram', 'whatsapp'}),
]
ORDER = ['Paid', 'Website', 'Inbound', 'Blog', 'Referral', 'App', 'Social',
         'Others']


# ── Qualification Status ──────────────────────────────────────────────
# The picklist the Zoho view shows, in its order. Two of these carry no rows
# in the current window; those are dropped rather than shown as empty rows.
STATUS_ORDER = [
    'Request Callback', 'Qualified', 'Not_Qualified', 'Not Contacted',
    'Lost-Contacted Late', 'Junk', 'Duplicate Lead', 'Attempt to contacted',
]
BLANK = '-No Value-'

# A handful of rows carry a stray spelling or an address typed into the field.
# Folding them keeps the breakdown to the real picklist rather than giving a
# one-row category its own line.
STATUS_FIX = {
    'not qualified': 'Not_Qualified',          # the spaced duplicate
    'wrong number/ invalid number': 'Junk',
    'switched off': 'Junk',
}


def norm_status(s):
    t = (s or '').strip()
    if not t:
        return BLANK
    fixed = STATUS_FIX.get(t.lower())
    if fixed:
        return fixed
    return t if t in STATUS_ORDER else 'Other'


def classify(s):
    t = (s or '').strip().lower()
    for name, vals in CLASS:
        if t in vals:
            return name
    return 'Others'


rows = list(csv.DictReader(open(SRC, encoding='utf-8', errors='replace')))

# ── Response timeline, from the two call systems ─────────────────────
# Every attempt on a lead, from SmartFlo (human) and Origa (AI), merged into
# one timeline per phone number. The CRM's own AI flags cannot carry this:
# OD_POC and AI_Qualification disagree with each other on ~5,400 leads, and
# OD_POC understates AI work by more than half. The call records are what
# actually happened, so attribution is taken from them.
#
# Joined on the last 10 digits of the phone, the only key the two systems
# share - Origa writes +91XXXXXXXXXX, SmartFlo writes assorted formats.
import glob
import re

ORIGA_GLOB = 'Origa Export/*.csv'
# The live Analytics view (ai_qualification_lead_events), pulled by
# scripts/_zapull.py. Covers 14 Aug 2026 onward; the exports above remain
# the only source for June and July.
ORIGA_LIVE = 'origa_events.csv'
SMARTFLO = 'inbound_call_records.csv'


def phone_key(v):
    d = re.sub(r'\D', '', v or '')
    return d[-10:] if len(d) >= 10 else ''


# Talk time per call, keyed (phone, start). Kept beside the timeline
# rather than inside it: the (when, who) tuple is unpacked in a dozen
# places and widening it would touch all of them. A call that never
# connected has no entry, so a median over this is a median over real
# conversations.
TALK = {}


def load_calls():
    """{phone: [(when, 'AI'|'Manual'|'Inbound'), ...]} sorted oldest first.

    Origa exports are pulled by hand and overlap: "Oct Origa 2" re-exports
    everything in "Oct Origa" plus the next eleven days. Loading both would
    count 1,236 calls twice, so calls are de-duplicated on
    (phone, timestamp, status) and the newest file simply wins.
    """
    out = collections.defaultdict(list)
    seen = set()
    for f in sorted(glob.glob(ORIGA_GLOB)):
        with open(f, encoding='utf-8', errors='replace') as fh:
            for r in csv.DictReader(fh):
                k = phone_key(r.get('Phone Number'))
                t = parse(r.get('Call Start Time'))
                if not (k and t):
                    continue
                sig = (k, t, (r.get('Status') or '').strip())
                if sig in seen:
                    continue
                seen.add(sig)
                out[k].append((t, 'AI'))
                try:
                    _d = int(r.get('Duration') or 0)
                except ValueError:
                    _d = 0
                if _d > 0:
                    TALK[(k, t)] = _d
    # ── Origa, live from Zoho Analytics ──────────────────────────────
    # An EVENT log, not a call log: only the rows carrying a callTs are
    # calls. The other 46,672 are registered / scheduled / no-answer state
    # changes, which say nothing about when we dialled.
    #
    # Dates are dd/mm/yyyy here and ISO in the manual exports, so they are
    # parsed separately and normalised before the de-dupe sees them.
    try:
        lead_phone = {}
        with open(SRC, encoding='utf-8', errors='replace') as fh:
            for r in csv.DictReader(fh):
                ph = phone_key(r.get('Phone') or r.get('Mobile'))
                if not ph:
                    continue
                for key in ((r.get('id') or '').strip(),
                            (r.get('LeadID_Auto') or '').strip()):
                    if key:
                        lead_phone[key] = ph
        live_n = live_skip = 0
        with open(ORIGA_LIVE, encoding='utf-8-sig', errors='replace') as fh:
            for r in csv.DictReader(fh):
                ts = (r.get('callTs') or '').strip()
                if not ts:
                    continue                      # a state change, not a call
                k = lead_phone.get((r.get('leadId') or '').strip())
                if not k:
                    live_skip += 1
                    continue
                try:
                    t = datetime.datetime.strptime(ts[:19], '%d/%m/%Y %H:%M:%S')
                except ValueError:
                    continue
                sig = (k, t, (r.get('callStatus') or '').strip())
                if sig in seen:
                    continue
                seen.add(sig)
                out[k].append((t, 'AI'))
                live_n += 1
                try:
                    _d = int(r.get('callDuration') or 0)
                except ValueError:
                    _d = 0
                if _d > 0:
                    TALK[(k, t)] = _d
        print('origa live: %d calls added, %d unmatched to a lead'
              % (live_n, live_skip))
    except FileNotFoundError:
        print('origa live: %s not found - manual exports only' % ORIGA_LIVE)

    try:
        with open(SMARTFLO, encoding='utf-8', errors='replace') as fh:
            for r in csv.DictReader(fh):
                k = phone_key(r.get('client_number'))
                if not k:
                    continue
                t = parse((r.get('call_date') or '') + 'T' +
                          (r.get('call_time') or ''))
                if t:
                    # Direction matters: a "callback" is us dialling out, an
                    # "inbound" is the customer ringing us. Only the first is
                    # a response.
                    kind = ('Inbound'
                            if (r.get('call_direction') or '').strip() == 'inbound'
                            else 'Manual')
                    out[k].append((t, kind))
                    try:
                        _d = int(r.get('answered_seconds') or 0)
                    except ValueError:
                        _d = 0
                    if _d > 0:
                        TALK[(k, t)] = _d
    except FileNotFoundError:
        pass
    for v in out.values():
        v.sort()
    return out

# Working hours: 9am-7pm, every day. ONE definition for the whole build.
#
# There used to be two pairs here and a third in kra.js (HR_FROM/HR_TO at
# 9-18), so "working hours" meant 10-19 on the lead tables, 9-19 on the
# callback charts and 9-18 on the hourly grid - three different answers
# to one question, and the 6pm hour was graded in one place and dropped
# in another. The callback data settles it: real outbound volume runs
# 9am through 7pm, so that is the window everywhere now.
#
# WORK_* is the half-open hour range [FROM, TO), i.e. a call at 18:59 is
# inside and one at 19:00 is not. CB_WORK_* is kept as a name so the
# callback code reads clearly, but it is the same window.
WORK_FROM, WORK_TO = 9, 19
CB_WORK_FROM, CB_WORK_TO = WORK_FROM, WORK_TO
# How many touchpoints the journey table follows. Four steps (0-3) covers
# the chain while it is still dense: 12,036 leads reach a fourth touch,
# 7,008 a fifth, and the tail past that is mostly long AI retry loops.
# Columns in the touchpoint table. The page folds everything past the
# fourth attempt into one expandable column, so this is how far that
# column can be opened, not how many are shown at rest.
TP_MAX = 8


def parse(s):
    try:
        return datetime.datetime.fromisoformat((s or '').replace('Z', '')[:19])
    except ValueError:
        return None


CALLS = load_calls()
print('call timeline: %d phone numbers' % len(CALLS))


# ── Worked By ─────────────────────────────────────────────
# Three routes, split on whether a qualifier was recorded.
# Lead_Qualified_POC holds whoever qualified the lead - it is not an
# AM-only field, though most of its 19 holders work AM products (one is
# 91% Virtual Office).
#
#   Agent     a POC is set: someone qualified it and is named.
#   Referral  no POC, source is a referral - brought in and handed
#             straight to an owner.
#   Others    no POC, not a referral. NOT unworked: all 28,497 have a
#             named owner, 159 distinct people, and 7,886 were actually
#             dialled. They were qualified through a process that does
#             not stamp this field.
#
# Together the three cover every lead created in the window.
AGENT, REFERRAL, OTHERS = 'Agent', 'Referral', 'Others'
# How a lead's calling ended, for the journey filter: the last two touches,
# the later being the one it was qualified after.
# The day this build ran: open-lead age is measured against it.
TODAY_D = datetime.date.today()
NO_CALL = 'No call record'
JOURNEYS = ['Agent → Agent', 'Agent → AI', 'AI → Agent', 'AI → AI', NO_CALL]

# ── Which lead does a call belong to? ──────────────────────────────
# 2,853 people in this window have more than one lead - one number carries
# eleven. The call join is keyed on the phone, so without this every lead on
# a number inherited the SAME calls: a June dial would be scored as the
# first response to an August enquiry from the same person, flattering 4,898
# leads' response times.
#
# A call is attributed to the LATEST lead created before it, which is the
# one the agent was working. Calls before any lead on that number belong to
# none of them.
lead_times = collections.defaultdict(list)
for x in rows:
    k = phone_key(x.get('Phone') or x.get('Mobile'))
    c = parse(x.get('Created_Time'))
    if k and c:
        lead_times[k].append(c)
for v in lead_times.values():
    v.sort()


# One physical call can reach us as two rows. From 22 Oct 2026 the telephony
# feed began logging an answered inbound and the leg that connects it to an
# agent separately, 1-3 seconds apart, and a second row is a second attempt
# as far as every table here is concerned - which is why Nov's 3rd attempt
# read 6 minutes against October's 123.
#
# The threshold is read off the data, not guessed. Adjacent calls cluster
# hard at 0-4s (7,054 pairs, 67% of them inbound->callback) and then drop to
# a flat ~250/second baseline where the four directions are evenly spread,
# which is what independent calls look like. LEG_WINDOW sits on that edge.
#
# Inbound calls are NOT dropped - they stay in the chain as touches. Only the
# duplicate row is folded away, and the survivor keeps the EARLIER timestamp
# (when the phone actually rang) and the more informative channel: a human
# leg outranks an AI one, so a collapsed pair is never mislabelled as AI.
LEG_WINDOW = 5


def collapse_legs(seq):
    """Fold re-logged legs of one physical call into a single touch."""
    out = []
    for t, who in seq:
        if out and (t - out[-1][0]).total_seconds() <= LEG_WINDOW:
            # same call, logged twice - keep the first ring, best channel
            if out[-1][1] == 'AI' and who != 'AI':
                out[-1] = (out[-1][0], who)
            continue
        out.append((t, who))
    return out


def calls_for(key, created):
    """The calls that belong to THIS lead, not merely to this phone."""
    if not key:
        return []
    starts = lead_times.get(key, ())
    # the next lead on this number, if any - calls from then on are its
    nxt = None
    for t in starts:
        if t > created:
            nxt = t
            break
    mine = [e for e in CALLS.get(key, ())
            if e[0] >= created and (nxt is None or e[0] < nxt)]
    return collapse_legs(mine)


recs = []
for x in rows:
    poc = (x.get('Lead_Qualified_POC') or '').strip()
    src_raw = (x.get('Lead_Source') or '').strip().lower()
    if poc:
        route = AGENT
    elif src_raw.startswith('referral'):
        route = REFERRAL
    else:
        route = OTHERS
    created = parse(x.get('Created_Time'))
    if not created:
        continue
    m = created.strftime('%Y-%m')
    if not (FROM <= m <= TO):
        continue
    # ISO week, so the AM tables can be read at week grain as well as month.
    # Labelled by its own number rather than its Monday: a week can straddle
    # two months, and dating it by the Monday would file the last week of a
    # month under the next one.
    iso = created.isocalendar()
    w = '%04d-W%02d' % (iso[0], iso[1])
    # The creation date itself, for the Day grain and the custom date range.
    # Carried for the same reason as the ISO week above: neither can be
    # derived from DIM.month, so the row has to hold it. Interned into a
    # dimension like every other repeated string - 190-odd distinct dates
    # across the window against 92k leads, so the index costs far less than
    # the date would on every row.
    dstr = created.strftime('%Y-%m-%d')
    # How far into its own period this lead falls, so "Till date" can cut
    # every period at the same point. One number per grain, because the
    # offsets differ: day 20 of a month, day 20 of a quarter and weekday 3
    # are not the same cut.
    q_start = datetime.date(created.year, ((created.month - 1) // 3) * 3 + 1, 1)
    fy_start = datetime.date(created.year if created.month >= 4
                             else created.year - 1, 4, 1)
    elapsed = (
        created.day,                                    # within the month
        iso[2],                                         # within the ISO week (Mon=1)
        (created.date() - q_start).days + 1,            # within the quarter
        (created.date() - fy_start).days + 1,           # within the financial year
    )

    status = norm_status(x.get('Qualification_Status'))
    qual = status == 'Qualified'
    # The first three attempts after the lead was created, each with the
    # system that made it. Three because the tail thins out fast: 77% of
    # leads get a first response, 50% a second, 37% a third.
    key = phone_key(x.get('Phone') or x.get('Mobile'))
    seq = calls_for(key, created)
    # An inbound call is the customer reaching US - it is not a response, and
    # for a call-sourced lead it is the very call that created the record, so
    # counting it would score a near-zero first response on 4,745 leads and
    # pull the median down by about a quarter. The responses below are
    # outbound dials and AI calls only; the inbound fact is kept separately
    # so it stays visible rather than silently excluded.
    # The touchpoint chain, for the journey table. Human means a person was
    # on the call either way round - we dialled out (Manual) or the customer
    # rang in (Inbound); AI means Origa. Step 0 is lead creation to the first
    # touch, so the chain the page draws is 0 -> 1 -> 2 -> 3.
    chain = [(int((t0 - created).total_seconds()),
              0 if w == 'AI' else 1) for t0, w in seq[:TP_MAX + 1]]

    # Did the CUSTOMER ring us before we owed them a response?
    #
    # The inbound call stays in the chain - it is a real contact and the
    # journey table should show it - but it is not an ATTEMPT, and the
    # response-time cards must not read it as one. Two different ways it
    # was being misread, both from the same cause:
    #
    #   4,687 leads here open on an inbound call. For most the customer
    #   rang within seconds of the form, so the lead scored a near-instant
    #   first response nobody made. For a few hundred the inbound call came
    #   months later - lead myHQLS453883 was qualified two minutes after it
    #   arrived on 5 Jun and then scored a 193-day "1st attempt" off an
    #   inbound call on 15 Dec, five months after it was marked Lost.
    #
    # Either way the premise is wrong: when they ring us, no outbound
    # attempt was owed. Such a lead is EXCUSED from the attempt SLAs
    # rather than being given a better or worse time, because there is no
    # attempt to time. It still counts everywhere else.
    inb_first = 1 if (seq and seq[0][1] == 'Inbound') else 0

    # How the lead's calling ENDED: the last two touches, the later of which
    # is the one it was qualified after. Taken from the full sequence, not
    # the capped chain above - on a long chain the final touch is exactly
    # the one the cap would drop. A lead touched once has no pair, and one
    # nobody called has no journey at all; both are their own buckets rather
    # than being forced into a pair they do not have.
    _ch = lambda w: 'AI' if w == 'AI' else 'Agent'
    # A lead touched once has no PAIR, but it still has a channel, and
    # splitting it off left two buckets that answered no question anyone
    # asked. It now counts as that channel's own pair - one AI call is
    # AI → AI - so Agent → AI and AI → Agent mean what they say: two or
    # more calls that changed hands.
    if not seq:
        journey = NO_CALL
    elif len(seq) == 1:
        journey = '%s → %s' % (_ch(seq[0][1]), _ch(seq[0][1]))
    else:
        journey = '%s → %s' % (_ch(seq[-2][1]), _ch(seq[-1][1]))

    # The two ends of the chain, each usable on its own: who opened the lead
    # and who made the last touch before it was qualified. Kept separate from
    # `journey` so the two can be combined freely - "the AI opened it and an
    # agent closed it" is a different question from the last-two-touch pair,
    # and on a long chain the two are not the same leads.
    first_by = _ch(seq[0][1]) if seq else NO_CALL
    last_by = _ch(seq[-1][1]) if seq else NO_CALL

    inbound_first = bool(seq) and seq[0][1] == 'Inbound'
    outs = [e for e in seq if e[1] != 'Inbound']
    resp = [(int((t0 - created).total_seconds()), who) for t0, who in outs[:3]]
    while len(resp) < 3:
        resp.append((-1, ''))

    # How the lead was first reached, as the call records tell it - not as
    # OD_POC claims. The no-call bucket is named for what we can actually
    # see: neither system logged a call. That is not the same as nobody
    # having contacted the lead - email and WhatsApp leave no call record -
    # so it must not be labelled "never reached".
    if not key:
        reach = 'No phone'
    elif inbound_first:
        reach = 'Inbound first'          # they called us before we called them
    elif not outs:
        reach = 'No call record'
    elif len(set(w for _, w in outs)) == 1:
        reach = 'AI only' if outs[0][1] == 'AI' else 'Manual only'
    else:
        reach = 'AI first' if outs[0][1] == 'AI' else 'Manual first'

    # Why a lead failed, where the status says it did. Each only applies to
    # its own status - a Qualified lead has no Junk_Reason - so they are kept
    # as separate dimensions rather than folded into one "reason" column.
    lost = (x.get('Lost_Qualification') or '').strip() or BLANK
    junk = (x.get('Junk_Reason1') or '').strip() or BLANK

    # Both identifiers travel with the row so a figure can be opened into the
    # leads behind it: LeadID_Auto is what the team reads and searches on,
    # the Zoho record id is what a deep link needs. Each is stored as a bare
    # integer suffix and rebuilt in the browser - see ID_PREFIX / AUTO_PREFIX.
    zid = (x.get('id') or '').strip()
    auto = (x.get('LeadID_Auto') or '').strip()

    # A referral has no AM POC. Showing it as blank would put every referral
    # in one nameless row, so it is labelled by the owner who actually
    # worked it, marked so the two are never confused.
    who = poc if poc else ((x.get('Owner') or '').strip() or 'Unassigned')
    if route == REFERRAL:
        who = who + ' (referral)'
    elif route == OTHERS:
        who = who + ' (owner)'

    recs.append({
        'm': m,
        'route': route,
        'poc': who,
        'zid': zid,
        'auto': auto,
        # Lead creation as a unix minute (not second: the page only ever
        # prints to the minute, and /60 keeps the JSON a digit shorter on
        # 46k rows). The touchpoint chain stores offsets from here, so
        # this is what turns an offset back into a clock time.
        'cmin': int(created.timestamp() // 60),
        'co': (x.get('Company') or '').strip(),
        'lost': lost if status == 'Not_Qualified' else None,
        'junk': junk if status == 'Junk' else None,
        'src': classify(x.get('Lead_Source')),
        'prod': (x.get('Product') or '').strip() or '(blank)',
        'q': 1 if qual else 0,
        'st': status,
        'work': 1 if WORK_FROM <= created.hour < WORK_TO else 0,
        'w': w,
        'd': dstr,
        'el': elapsed,
        'chain': chain,
        'inb_first': inb_first,
        'journey': journey,
        'first_by': first_by,
        'last_by': last_by,
        'frt': resp[0][0],
        'r': resp,
        'reach': reach,
        # Marketing attribution. Normalised the way the Lead Management
        # dashboard does it - stripped of stray quotes and lower-cased -
        # so the same campaign spelled two ways is one row, not two.
        'camp': (x.get('Campaign') or '').strip('\'"').lower(),
        # The city the lead asked for, not where it was served. Blank on
        # ~29% of leads, shown as its own bucket rather than hidden.
        'city': (x.get('City_Preferred') or '').strip() or '(blank)',
        # How many times we dialled THIS lead (outbound and AI only - an
        # inbound call is the customer reaching us, not an attempt), and
        # how many days it has been open. Both only mean anything for a
        # lead still in the funnel, but they are cheap and carried for all.
        'att': sum(1 for _, w in seq if w != 'Inbound'),
        'age': (TODAY_D - created.date()).days,
        # Median talk time across this lead's own calls, and how long it
        # took to reach Qualified. The second is measured to
        # Modified_Time, which is the LAST edit of any kind, not the
        # moment the status changed - Zoho does not expose that in this
        # extract. It is therefore an upper bound, and the card says so.
        'talk': (lambda ds: sorted(ds)[len(ds) // 2] if ds else -1)(
            [TALK[(key, t0)] for t0, _w in seq if (key, t0) in TALK]),
        'qt': (lambda m: int((m - created).total_seconds())
               if (qual and m and m >= created) else -1)(
            parse(x.get('Modified_Time'))),
        # Did this lead reach a site visit? Visit is the first real
        # milestone past Qualified, and the stages after it imply the
        # visit happened. Carried on the lead row so the agent table's
        # visit figures can open the leads behind them.
        # Did Origa QUALIFY this lead itself? The AI appears as a POC in
        # the agent table, so its leads must be findable the same way a
        # person's are - and it is not named in Lead_Qualified_POC.
        #
        # Only its own verdict counts. A lead it transferred to a human,
        # or rejected, was settled by that person and belongs on their
        # row: "ATC Transferred to Human" is Origa handing the work
        # over, not doing it.
        'ai': 1 if (x.get('AI_Qualification') or '').strip() == 'Qualified'
              else 0,
        'bkd': 1 if (x.get('Dedicated_Stage') or '').strip() == 'Subscribed' else 0,
        'vis': 1 if (x.get('Dedicated_Stage') or '').strip() in (
            'Visit', 'Negotiation', 'Subscribed') else 0,
    })

months = sorted({r['m'] for r in recs}, reverse=True)      # newest first, as Zoho
weeks  = sorted({r['w'] for r in recs}, reverse=True)      # newest first too
days   = sorted({r['d'] for r in recs}, reverse=True)      # newest first too
pocs   = sorted({r['poc'] for r in recs})
prods  = sorted({r['prod'] for r in recs})
srcs   = [s for s in ORDER if any(r['src'] == s for r in recs)]

# Keep the view's own order, then anything unexpected, then blanks last.
# Only the statuses that actually occur in this window. A retired value
# like "Lost-Contacted Late" (none since June 2026) would otherwise sit in
# every table as a permanent empty row.
stats = [s for s in STATUS_ORDER if any(r['st'] == s for r in recs)]
for extra in ('Other', BLANK):
    if any(r['st'] == extra for r in recs):
        stats.append(extra)
ti = {s: i for i, s in enumerate(stats)}

routes = [AGENT, REFERRAL, OTHERS]
ri = {r: i for i, r in enumerate(routes)}

# Who reached the lead first, in the order the filter should list them.
REACH_ORDER = ['Manual only', 'AI only', 'Manual first', 'AI first',
               'Inbound first', 'No call record', 'No phone']
reaches = [x for x in REACH_ORDER if any(r['reach'] == x for r in recs)]
hi = {x: i for i, x in enumerate(reaches)}
# the system behind each response slot: '' when there was no such response
WHO = ['', 'Manual', 'AI']
wi = {w: i for i, w in enumerate(WHO)}

# Lead identifiers, stored as integer suffixes. Every Zoho record id in this
# window shares the prefix 2489706000 and every LeadID_Auto starts myHQLS, so
# shipping the common part 36,000 times would cost ~0.6 MB for no information.
ID_PREFIX = '2489706000'
AUTO_PREFIX = 'myHQLS'


def suffix(value, prefix):
    """The varying tail of an id, as an int; 0 when it does not fit the shape."""
    if value.startswith(prefix):
        tail = value[len(prefix):]
        if tail.isdigit():
            return int(tail)
    return 0

# Reason dimensions, alphabetical with the blank last, as the Zoho views show
# them. -1 in a packed row means "this status has no such reason".
def reason_dim(key):
    vals = sorted({r[key] for r in recs if r[key] and r[key] != BLANK})
    if any(r[key] == BLANK for r in recs):
        vals.append(BLANK)
    return vals

losts = reason_dim('lost')
junks = reason_dim('junk')
li = {s: i for i, s in enumerate(losts)}
ji = {s: i for i, s in enumerate(junks)}

pi = {p: i for i, p in enumerate(pocs)}
di = {p: i for i, p in enumerate(prods)}
si = {s: i for i, s in enumerate(srcs)}
mi = {m: i for i, m in enumerate(months)}
wki = {w: i for i, w in enumerate(weeks)}
dyi = {d: i for i, d in enumerate(days)}
# ── Other metrics: DID spam rate, and agent productivity ──────────────
# Both read the SmartFlo call records rather than the leads, so they are
# aggregated here rather than derived from the lead rows.
#
# DID spam rate: a number that gets flagged as spam stops being picked
# up, so pickup rate per DID per month is the closest thing to a spam
# signal the data holds. Split by direction, because an inbound call to
# a DID and an outbound dial from it answer different questions.
#
#   did_rows: [didIdx, monthIdx, outDials, outAnswered, inCalls, inAnswered]
#
# Agent productivity: SmartFlo writes agent_name only on ANSWERED calls
# (127,201 missed rows carry none), so there is no per-agent answer rate
# to report and none is shown. What it does support is volume, talk time
# and days worked.
#
#   agent_rows: [agentIdx, monthIdx, calls, talkSecs, medianTalk, days,
#                inbound, outbound]
# Keyed on campaign as well as DID and day: which number served which
# campaign is the question the table could not answer before.
did_agg = collections.defaultdict(lambda: [0, 0, 0, 0])
# (did, month, hour) -> [outDials, outAns, inCalls, inAns]. Separate from
# did_agg because the hour axis is sparse - most DID/hour cells are empty.
hour_agg = collections.defaultdict(lambda: [0, 0, 0, 0])
# (did, month) -> [sumSecs, n] over FIRST dials only.
first_agg = collections.defaultdict(lambda: [0, 0])
# attemptNo -> [dials, answered], for the Origa benchmark.
sf_attempt = collections.defaultdict(lambda: [0, 0])
# (client_number, month) -> [(ts, did, answered)], to derive attempt order.
_dial_seq = collections.defaultdict(list)
# Dialler campaigns are collapsed to CATEGORIES, not listed by name. The
# raw names are per-city sprints ("Bangalore Outreach", "Outreach Sprint
# v1", and two spellings of "Campagin"), which put thirteen near-duplicate
# rows in the filter and named individual campaigns on a shared dashboard.
# Outreach is one thing here; the city split lives on the Outreach tab.
# Untagged calls are EXCLUDED from the DID table entirely, not bucketed:
# 6,935 outbound dials carry no campaign_name, spread thinly across all
# 43 DIDs. Returning None drops the row before it is aggregated, so the
# campaign filter and the Grand Summary agree - the alternative, hiding
# the option while keeping the calls, would leave a total the filters
# could never reproduce.
def did_camp(v):
    c = (v or '').strip()
    # A blank campaign used to return None, and the caller dropped the
    # call entirely. That removed 16,096 calls spread over 44 DIDs that
    # otherwise appear in the table - so those numbers reported short
    # totals with nothing on screen to say so. They are their own bucket
    # now: a call with no campaign is still a call that DID placed.
    if not c:
        return '(no campaign)'
    low = c.lower()
    if 'outreach' in low:
        return 'Outreach'
    # "Incoming Calls" / "Incoming Campagin" are the missed-call queue:
    # someone rang a DID, we did not pick up, and an agent rings back.
    # In the DID table - outbound only - every row here is that callback
    # leg, 33,432 dials. The campaign also carries 28,120 genuine inbound
    # calls, which the table does not show at all.
    if 'incoming' in low:
        return 'Missed Call callback'
    if 'qualification' in low:
        return 'Lead Qualification'
    return c


did_camps = set()
ag_agg = collections.defaultdict(lambda: {'n': 0, 'talk': 0, 'dur': [],
                                          'days': set(), 'in': 0, 'out': 0})
# Lead Source belongs to the LEAD, not the call, so the call-side
# aggregates cannot carry it. The source filter therefore narrows the
# lead-side columns (qualified, visits) and leaves the call columns
# whole; the table says so rather than pretending otherwise.
poc_src = collections.defaultdict(lambda: [0, 0])    # (poc, month, src)
try:
    with open(SMARTFLO, encoding='utf-8', errors='replace') as fh:
        for r in csv.DictReader(fh):
            d = (r.get('call_date') or '').strip()
            m = d[:7]
            if not (d and FROM <= m <= TO):
                continue
            inbound = (r.get('call_direction') or '').strip() == 'inbound'
            answered = (r.get('status') or '').strip() == 'answered'
            did = (r.get('did_number') or '').strip()
            dom = int(d[8:10]) if len(d) >= 10 and d[8:10].isdigit() else 0
            dcamp = did_camp(r.get('campaign_name'))
            if did and dcamp:
                did_camps.add(dcamp)
                a = did_agg[(did, m, dom, dcamp)]
                hr = (r.get('hour_of_day') or '').strip()
                hr = int(hr) if hr.isdigit() and 0 <= int(hr) <= 23 else None
                h = hour_agg[(did, m, dom, hr)] if hr is not None else None
                if inbound:
                    a[2] += 1
                    if h:
                        h[2] += 1
                    if answered:
                        a[3] += 1
                        if h:
                            h[3] += 1
                else:
                    a[0] += 1
                    if h:
                        h[0] += 1
                    if answered:
                        a[1] += 1
                        if h:
                            h[1] += 1
                    # Outbound only: the order dials went out to one
                    # number, so attempt 1 can be told from attempt 5.
                    cn = (r.get('client_number') or '').strip()
                    if cn:
                        _dial_seq[(cn, m)].append(
                            (d + ' ' + (r.get('call_time') or ''),
                             did, answered))
            # "Jyoti Singh-Extension" is Jyoti Singh on a second
            # handset, not a second agent: fold the suffix away so one
            # person is one row.
            ag = (r.get('agent_name') or '').split('-Extension')[0].strip()
            if ag:
                g = ag_agg[(ag, m, dom)]
                g['n'] += 1
                g['days'].add(d)
                g['in' if inbound else 'out'] += 1
                try:
                    secs = int(r.get('answered_seconds') or 0)
                except ValueError:
                    secs = 0
                if secs > 0:
                    g['talk'] += secs
                    g['dur'].append(secs)
except FileNotFoundError:
    pass

# Attempt order, derived: SmartFlo records no attempt counter, so dials
# to one number inside a month are sorted by time and numbered. Used only
# for the Origa benchmark, where comparing headline rates alone would
# flatter SmartFlo - its deep retries pick up worse and drag its own
# average down, so like-for-like needs the attempt axis.
for (_cn, _m), _seq in _dial_seq.items():
    _seq.sort()
    for _i, (_ts, _did, _ans) in enumerate(_seq, 1):
        _b = sf_attempt[min(_i, 8)]          # 8+ folded; the tail is thin
        _b[0] += 1
        if _ans:
            _b[1] += 1

# First-dial latency: lead Created_Time -> the first outbound dial to
# that number. Joined on the last 10 digits, which resolves 94% of
# dialled numbers. Only the FIRST dial counts; a retry days later is not
# a response time.
_lead_created = {}
try:
    with open(SRC, encoding='utf-8', errors='replace') as fh:
        for r in csv.DictReader(fh):
            _ct = (r.get('Created_Time') or '').strip()
            if not _ct:
                continue
            for _c in (r.get('Phone'), r.get('Mobile')):
                _k = phone_key(_c)
                if _k and _k not in _lead_created:
                    try:
                        _lead_created[_k] = datetime.datetime.strptime(
                            _ct[:19], '%Y-%m-%dT%H:%M:%S')
                    except ValueError:
                        pass
except FileNotFoundError:
    pass

# (did, month, day) -> list of latencies in seconds, for a median per
# cell. The day rides along so a custom date range narrows this column
# with the rest of the table instead of staying month-wide.
_first_lat = collections.defaultdict(list)
_first_seen = {}
for (_cn, _m), _seq in _dial_seq.items():
    if not _seq:
        continue
    _ts, _did, _ans = _seq[0]
    _k = phone_key(_cn)
    _lc = _lead_created.get(_k)
    if not _lc:
        continue
    try:
        _t = datetime.datetime.strptime(_ts[:19], '%Y-%m-%d %H:%M:%S')
    except ValueError:
        continue
    _sec = (_t - _lc).total_seconds()
    # A dial before the lead exists is a data fault, not a fast desk;
    # beyond 90 days it is a re-engagement, not a first response.
    if 0 <= _sec <= 90 * 86400:
        _first_lat[(_did, _m, _t.day)].append(_sec)

def _median(v):
    v = sorted(v)
    n = len(v)
    if not n:
        return 0
    return int(v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2)

for _key, _v in _first_lat.items():
    first_agg[_key] = [_median(_v), len(_v)]

# ── Visits per qualifier ──────────────────────────────────────────────
# The call records name the agent who took the call; the leads name the
# POC who qualified them. The two rosters are the same people written
# differently - "Akansha" vs "Akansha Dhingiya", "Jyoti Singh-Extension"
# vs "Jyoti Singh" - so they are reconciled on a normalised name. All 16
# call agents resolve to exactly one POC under this rule; anything that
# did not resolve would simply show no visit figures rather than be
# guessed at.
_POC_ALL = {(_x.get('Lead_Qualified_POC') or '').strip().lower()
            for _x in rows if (_x.get('Lead_Qualified_POC') or '').strip()}


def _nm(v):
    """Join key between the call roster and the lead roster.

    The two systems write the same person at different lengths:
    "Akansha" against "Akansha Dhingiya", "Gagan Preet" against "Gagan
    Preet Kaur Gandhi", "Jyoti Singh-Extension" against "Jyoti Singh".
    An exact match wins; otherwise the name resolves to the POC it is a
    prefix of, but only when exactly one POC qualifies - "Anuj Yadav"
    and "Anuj Verma" are two people and must not be merged.
    """
    n = ' '.join((v or '').split('-Extension')[0].lower().split())
    if not n:
        return n
    if n in _POC_ALL:
        return n
    pre = [p for p in _POC_ALL if p.startswith(n + ' ')]
    return pre[0] if len(pre) == 1 else n


# [qualified, visited, booked]
poc_visits = collections.defaultdict(lambda: [0, 0, 0])
poc_vis_src = collections.defaultdict(lambda: [0, 0, 0])
# A qualified lead whose qualifier is not on the call roster has no row
# of its own in the agent table - either no Lead_Qualified_POC at all
# (almost all Referrals, which go straight to an owner) or a qualifier
# who does not take calls. Both go in one bucket rather than being
# dropped, or the table's totals silently disagree with Zoho's.
NO_POC = 'Outside the call desk'
_CALL_AGENTS = {' '.join((a or '').split('-Extension')[0].lower().split())
                for a in ag_agg and {k[0] for k in ag_agg} or set()}


def _on_desk(poc):
    """Is this qualifier one of the people who takes calls?"""
    k = _nm(poc)
    if k in _CALL_AGENTS:
        return True
    first = k.split()[0] if k else ''
    return any(a.split()[0] == first for a in _CALL_AGENTS if a)
for x in rows:
    poc = (x.get('Lead_Qualified_POC') or '').strip()
    poc = poc if (poc and _on_desk(poc)) else NO_POC
    created = parse(x.get('Created_Time'))
    if not created:
        continue
    m = created.strftime('%Y-%m')
    if not (FROM <= m <= TO):
        continue
    if norm_status(x.get('Qualification_Status')) != 'Qualified':
        continue
    _stage = (x.get('Dedicated_Stage') or '').strip()
    visited = _stage in ('Visit', 'Negotiation', 'Subscribed')
    # Booked is Subscribed: the deal closed. It is a subset of visited,
    # since a lead cannot subscribe without having visited.
    booked = _stage == 'Subscribed'
    # Visit is the first real milestone past Qualified; the stages after
    # it imply the visit happened, so they count too.
    for a in (poc_visits[(_nm(poc), m, created.day)],
              poc_vis_src[(_nm(poc), m, classify(x.get('Lead_Source')))]):
        a[0] += 1
        if visited:
            a[1] += 1
        if booked:
            a[2] += 1

# ── Origa as a seventeenth agent ──────────────────────────────────────
# The AI qualifies leads like a person does, so it earns a row beside
# the humans. Its calls come from its own export rather than SmartFlo -
# Origa dials outside the PBX - and its leads are those whose
# AI_Qualification says it reached a verdict.
AI_POC = 'Origa (AI)'
_ai_by_m = collections.defaultdict(lambda: {'n': 0, 'talk': 0, 'dur': [],
                                            'days': set()})
for f in sorted(glob.glob(ORIGA_GLOB)):
    with open(f, encoding='utf-8', errors='replace') as fh:
        for r in csv.DictReader(fh):
            t = parse(r.get('Call Start Time'))
            if not t:
                continue
            m = t.strftime('%Y-%m')
            if not (FROM <= m <= TO):
                continue
            g = _ai_by_m[(m, t.day)]
            g['n'] += 1
            g['days'].add(t.strftime('%Y-%m-%d'))
            try:
                d = int(r.get('Duration') or 0)
            except ValueError:
                d = 0
            if d > 0:
                g['talk'] += d
                g['dur'].append(d)

_ai_leads = collections.defaultdict(lambda: [0, 0, 0])
for x in rows:
    # Origa's own productivity is the leads IT qualified. A lead it
    # transferred to a human, or rejected, was settled by somebody else
    # and belongs on their row - counting it here would credit the AI
    # with 527 verdicts that were not its own.
    if (x.get('AI_Qualification') or '').strip() != 'Qualified':
        continue
    # And only leads that ARE qualified, as the human rows are, so the
    # figure matches the leads behind it.
    if norm_status(x.get('Qualification_Status')) != 'Qualified':
        continue
    c = parse(x.get('Created_Time'))
    if not c:
        continue
    m = c.strftime('%Y-%m')
    if not (FROM <= m <= TO):
        continue
    a = _ai_leads[(m, c.day)]
    a[0] += 1
    _st = (x.get('Dedicated_Stage') or '').strip()
    if _st in ('Visit', 'Negotiation', 'Subscribed'):
        a[1] += 1
    if _st == 'Subscribed':
        a[2] += 1

did_names = sorted({k[0] for k in did_agg})
_ddi = {d: i for i, d in enumerate(did_names)}
# '(none)' last, so the dropdown opens on a real campaign
did_camp_names = sorted(did_camps)
_dci = {c: i for i, c in enumerate(did_camp_names)}
did_packed = [[_ddi[d], mi[m], dom, _dci[c]] + v
              for (d, m, dom, c), v in sorted(did_agg.items()) if m in mi]
hour_packed = [[_ddi[d], mi[m], dom, h] + v
               for (d, m, dom, h), v in sorted(hour_agg.items())
               if m in mi and d in _ddi and h is not None]
first_packed = [[_ddi[d], mi[m], dom] + v
                for (d, m, dom), v in sorted(first_agg.items())
                if m in mi and d in _ddi and v[1]]

# Origa's own side of the benchmark. It records attemptNo itself, so
# unlike SmartFlo nothing is derived here. Only rows carrying a callTs
# are calls; the rest are state changes.
ai_attempt = collections.defaultdict(lambda: [0, 0])
ai_by_month = collections.defaultdict(lambda: [0, 0])
try:
    with open(ORIGA_LIVE, encoding='utf-8-sig', errors='replace') as fh:
        for r in csv.DictReader(fh):
            ts = (r.get('callTs') or '').strip()
            if not ts:
                continue
            try:
                t = datetime.datetime.strptime(ts[:19], '%d/%m/%Y %H:%M:%S')
            except ValueError:
                continue
            m = t.strftime('%Y-%m')
            if m not in mi:
                continue
            conn = (r.get('callStatus') or '').strip() == 'connected'
            an = (r.get('attemptNo') or '').strip()
            if an.isdigit():
                b = ai_attempt[min(int(an), 8)]
                b[0] += 1
                if conn:
                    b[1] += 1
            g = ai_by_month[m]
            g[0] += 1
            if conn:
                g[1] += 1
except FileNotFoundError:
    pass
agent_names = sorted({k[0] for k in ag_agg})
if _ai_by_m:
    agent_names.append(AI_POC)       # last, so it reads as the odd one out
if any(k[0] == _nm(NO_POC) for k in poc_visits):
    agent_names.append(NO_POC)
_agi = {a: i for i, a in enumerate(agent_names)}
agent_packed = []
# A day can carry qualified leads without any answered call - the lead
# was worked by email, or the call landed in another month. Those rows
# are emitted separately below so the figures are not silently dropped.
_seen_qv = set()
for (ag, m, dom), g in sorted(ag_agg.items()):
    if m not in mi:
        continue
    ds = sorted(g['dur'])
    # Qualified / visited are per (poc, month); they are attached to the
    # LAST day row of that month so a Till-date cut keeps them with the
    # days it keeps, and the month total is unchanged.
    v = poc_visits.get((_nm(ag), m, dom), (0, 0, 0))
    agent_packed.append([_agi[ag], mi[m], dom, g['n'], g['talk'],
                         ds[len(ds) // 2] if ds else 0, len(g['days']),
                         g['in'], g['out'], v[0], v[1], v[2]])
    _seen_qv.add((_nm(ag), m, dom))
# The qualified / visited days that had no answered call of their own.
for (nm_, m, dom), v in sorted(poc_visits.items()):
    if (nm_, m, dom) in _seen_qv or m not in mi:
        continue
    _i = next((i for a, i in _agi.items() if _nm(a) == nm_), None)
    if _i is None:
        continue
    agent_packed.append([_i, mi[m], dom, 0, 0, 0, 0, 0, 0,
                         v[0], v[1], v[2]])

# poc_vis_src is keyed by the normalised POC name, _agi by the raw
# agent name. One bridge, built from the same rule, so the per-source
# rows land against the right agent.
_nm2agi = {}
for _a, _i in _agi.items():
    _nm2agi.setdefault(_nm(_a), _i)

_ai_seen = set()
for (m, dom), g in sorted(_ai_by_m.items()):
    if m not in mi:
        continue
    ds = sorted(g['dur'])
    v = _ai_leads.get((m, dom), (0, 0, 0))
    _ai_seen.add((m, dom))
    # Origa dials out only, so inbound is 0 and outbound is every call.
    agent_packed.append([_agi[AI_POC], mi[m], dom, g['n'], g['talk'],
                         ds[len(ds) // 2] if ds else 0, len(g['days']),
                         0, g['n'], v[0], v[1], v[2]])
# days Origa qualified a lead without dialling that day
for (m, dom), v in sorted(_ai_leads.items()):
    if (m, dom) in _ai_seen or m not in mi:
        continue
    agent_packed.append([_agi[AI_POC], mi[m], dom, 0, 0, 0, 0, 0, 0,
                         v[0], v[1], v[2]])

_vq = sum(r[9] for r in agent_packed)
_vv = sum(r[10] for r in agent_packed)
print('did spam: %d DIDs, agents: %d (%d qualified, %d visited)'
      % (len(did_names), len(agent_names), _vq, _vv))

# ── Campaign performance ──────────────────────────────────────────────
# Which marketing campaigns bring leads that qualify, and which bring
# leads that do not. Keyed on the Zoho Campaign field, normalised the way
# the Lead Management dashboard normalises it so the two agree on what
# counts as one campaign.
#
# Pre-aggregated per campaign x month: 443 campaigns over 5 months is a
# few thousand rows, against 190k lead rows shipped whole.
#
#   [campIdx, monthIdx, prodIdx, srcIdx,
#    total, qualified, inFunnel, lost, junk, duplicate, noValue]
#
# In Funnel here is Not Contacted + Attempt to contacted + Request
# Callback - this page's status list carries Request Callback, and a lead
# waiting on a callback is still being worked. The Lead Management
# dashboard omits it; the table says so rather than differing silently.
CAMP_FUNNEL = {'Not Contacted', 'Attempt to contacted', 'Request Callback'}
# Keyed by product and source as well as month, so the table can answer
# "which campaign is bringing junk ON Office Leasing" rather than only
# the blended figure. The grain costs rows - campaign x month x product
# x source - but campaigns are narrow: most buy one product from one
# source, so the real row count stays close to campaign x month.
camp_agg = collections.defaultdict(lambda: [0, 0, 0, 0, 0, 0, 0])
for r in recs:
    c = r['camp']
    if not c:
        continue
    a = camp_agg[(c, r['m'], r['prod'], r['src'], r['city'])]
    a[0] += 1
    if r['st'] == 'Qualified':
        a[1] += 1
    elif r['st'] in CAMP_FUNNEL:
        a[2] += 1
    elif r['st'] == 'Not_Qualified':
        a[3] += 1
    elif r['st'] == 'Junk':
        a[4] += 1
    elif r['st'] == 'Duplicate Lead':
        a[5] += 1
    else:
        # -No Value- and anything else. 9% of attributed leads land here,
        # and without a column of their own the row would not add up: the
        # Dubai campaign is 1,273 leads with no status at all.
        a[6] += 1

camp_names = sorted({k[0] for k in camp_agg})
_cmi = {c: i for i, c in enumerate(camp_names)}
# Cities with real volume keep their own row; the long tail folds into
# Other so a 167-value filter does not become unusable.
_cy_n = collections.Counter(k[4] for k in camp_agg)
CITY_MIN = 200
camp_cities = sorted(c for c, n in _cy_n.items()
                     if n >= CITY_MIN and c != '(blank)')
camp_cities += ['Other', '(blank)']
_cyi = {c: i for i, c in enumerate(camp_cities)}
_cy = lambda c: _cyi.get(c, _cyi['Other'])
camp_packed = [[_cmi[c], mi[m], di[pr], si[sc], _cy(cy)] + a
               for (c, m, pr, sc, cy), a in sorted(camp_agg.items())
               if m in mi and pr in di and sc in si]
_ct = sum(a[0] for a in camp_agg.values())
print('campaigns: %d named, %d leads attributed (%.0f%% of all)'
      % (len(camp_names), _ct, 100.0 * _ct / max(len(recs), 1)))

# Only the journeys that actually occur, in the declared order.
journeys = [j for j in JOURNEYS if any(r['journey'] == j for r in recs)]
jyi = {j: i for i, j in enumerate(journeys)}
# Who opened the lead, and who made the last touch before it was qualified.
ENDS = ['Agent', 'AI', NO_CALL]
ends = [e for e in ENDS if any(r['first_by'] == e or r['last_by'] == e for r in recs)]
eni = {e: i for i, e in enumerate(ends)}

# one packed row per lead:
# ... and, at the end, attempts (outbound + AI dials to this lead) and
# age in days at build time - the two the open-lead funnel needs.
# [month, poc, source, product, qualified, inWorkingHours, frtSecs, status,
#  lostReason, junkReason, zohoIdSuffix, leadIdSuffix, companyIdx, route,
#  reachedBy, r1secs, r1who, r2secs, r2who, r3secs, r3who]
#  ... then week(21), el(22-25), journey(26), firstBy(27), lastBy(28),
#  att(29), age(30), talk(31), qt(32), vis(33), ai(34), bkd(35), day(36).
#  New columns are APPENDED - the JS reads these positions by number.
#  frtSecs and r1secs are the same number, kept so the old column index
#  stays valid for the three tables that already read it.
#  - the reasons are -1 where they do not apply
# `qualified` stays a 0/1 flag even though `status` now carries the same fact:
# three call sites sum it directly, and a flag is cheaper than a comparison.
# Company names repeat across leads (one firm enquires many times), so they
# are interned: the row carries an index into this list, not the string.
companies = sorted({r['co'] for r in recs if r['co']})
ci = {c: i for i, c in enumerate(companies)}

packed = [[mi[r['m']], pi[r['poc']], si[r['src']], di[r['prod']], r['q'],
           r['work'], r['frt'], ti[r['st']],
           li[r['lost']] if r['lost'] else -1,
           ji[r['junk']] if r['junk'] else -1,
           suffix(r['zid'], ID_PREFIX), suffix(r['auto'], AUTO_PREFIX),
           ci.get(r['co'], -1), ri[r['route']], hi[r['reach']],
           r['r'][0][0], wi[r['r'][0][1]],
           r['r'][1][0], wi[r['r'][1][1]],
           r['r'][2][0], wi[r['r'][2][1]],
           wki[r['w']],
           r['el'][0], r['el'][1], r['el'][2], r['el'][3],
           jyi[r['journey']],
           eni[r['first_by']], eni[r['last_by']],
           r['att'], r['age'], r['talk'], r['qt'], r['vis'],
           r['ai'], r['bkd'],
           # APPENDED, never inserted: the JS hardcodes every column index
           # above (WEEK = 21, FIRSTBY = 27 and so on), so a new column in
           # the middle would silently shift all of them. Day goes last.
           dyi[r['d']]] for r in recs]

# ── Touchpoint journey ────────────────────────────────────
# One row per lead that was touched at all, carrying the chain itself rather
# than pre-computed medians: the page filters by channel pair and re-medians
# live, which a pre-aggregated table could not do.
#
#   [month, product, route, qualified, week, elM, elW, elQ, elY, work,
#    status, autoId, age, created, zid, day, inbFirst, t0, c0, t1, c1, ...]
#
# `autoId` is the LeadID_Auto suffix, the same integer the lead rows carry,
# so a worklist card built off this table can name the leads behind it
# instead of only counting them. 0 when the lead has no myHQLS id.
# `age` is the lead's age in DAYS at build time, the same figure the lead
# rows carry, so a worklist can ask "open longer than N days" without
# re-deriving it from a touch timestamp - which would measure the wrong
# thing, since the last touch is not when the lead was created.
#
# `qualified` stays as the 0/1 the channel filter reads; `status` is the
# full outcome index, so the table can report Lost and Junk shares and
# the in-funnel split per step, not only the qualified one.
#
# where tN is SECONDS SINCE LEAD CREATION for touch N and cN its channel
# (0 = AI, 1 = Human). Gaps are differences of consecutive tN, computed in
# the page, so the same row serves every step.
tp_recs = [r for r in recs if r['chain']]
tp_packed = []
for r in tp_recs:
    row = [mi[r['m']], di[r['prod']], ri[r['route']], r['q'], wki[r['w']],
           r['el'][0], r['el'][1], r['el'][2], r['el'][3], r['work'],
           ti[r['st']],
           suffix(r['auto'], AUTO_PREFIX) if r['auto'] else 0,
           r['age'],
           # 13: created, unix minutes. 14: the Zoho id, so the attempt
           # drill-down can link each row straight to the CRM record.
           r['cmin'],
           suffix(r['zid'], ID_PREFIX) if r['zid'] else -1,
           # 15: the AM date, for the Day grain and the custom range.
           # Unlike the lead table this CANNOT be appended: the touch
           # pairs below are variable-length and run to the end of the
           # row, so anything added after them would collide with a
           # deeper chain. It goes last in the FIXED header instead,
           # which is why TP_T0 moves from 15 to 16.
           dyi[r['d']],
           # 16: the customer rang US first, so no outbound attempt was
           # owed and the response-time cards skip this lead. Same reason
           # as the AM date above: it goes in the FIXED header, before the
           # variable-length touch pairs, so TP_T0 moves from 16 to 17.
           r['inb_first']]
    for secs, ch in r['chain']:
        row.append(secs)
        row.append(ch)
    tp_packed.append(row)

_tp_depth = collections.Counter(len(r['chain']) for r in tp_recs)
print('touchpoints: %d leads touched, %d untouched; depth %s'
      % (len(tp_recs), len(recs) - len(tp_recs),
         ' '.join('%d:%d' % (k, _tp_depth[k]) for k in sorted(_tp_depth))))

# ── Inbound call volume ───────────────────────────────
# Every inbound call, by day, split the way SmartFlo splits it. This is the
# call side of the Inbound tab: the Calls Leads Report above counts LEADS
# created from inbound calls, which is a much smaller set (one lead can take
# several calls, and most calls create no lead at all).
#
#   [dayIdx, answered, agentMissed, queueWithin, queueAfter]
#
# Pre-aggregated per day rather than shipped per call: 33k call rows would
# add megabytes to the payload to answer a question that is only ever asked
# by day.
IB_BUCKETS = ['Answered', 'Agent Missed',
              'Queue Missed - Within Hours', 'Queue Missed - After Hours']

# ── DID -> segment ─────────────────────────────────────────────────────
# Which demand source an inbound call came from, read off the number it
# landed on. Until now every inbound figure mixed them together, so
# "answer rate" was an average over traffic that behaves nothing alike.
#
# The experiment: each landing page gets its own number, so the six
# AM/VO numbers below separate organic from paid and high from low
# intent. The three AM numbers are already live. The three VO numbers
# start tomorrow (17 Dec 2026) - until then their rows are the old
# routing, so read VO as a baseline rather than as campaign performance.
#
# OG Website Number is NOT a legacy bucket. It is the number on the main
# website, it stays there, and it is the overwhelming majority of real
# inbound traffic: 32,619 of 45,498 calls (72%), still 3,018 in December
# alone. The six experiment numbers together carry about 2,500 inbound
# calls across six months. Anyone reading a segment chart needs to see
# that proportion, not a split that implies the experiment numbers are
# where the demand is.
#
# Everything else is 'Other' - 35 further DIDs carrying 10,338 calls
# between them. It must stay visible or the segment rows stop summing to
# the totals every other table on the page prints.
IB_SEGMENTS = [
    ('918065915384', 'OG Website Number'),
    ('918065077886', 'AM - Organic'),
    ('918065077214', 'AM - Paid High Intent'),
    ('918065076198', 'AM - Paid Low Intent'),
    ('918065903257', 'VO - Organic'),
    ('918065061037', 'VO - Paid High Intent'),
    ('918065074646', 'VO - Paid Low Intent'),
]
IB_SEG_LABELS = [lab for _, lab in IB_SEGMENTS] + ['Other']
IB_SEG_OTHER = len(IB_SEGMENTS)
# The feed writes the number as "+9180...", the register without the "+".
_ib_seg_of = {did: i for i, (did, _) in enumerate(IB_SEGMENTS)}
def ib_seg_idx(did):
    return _ib_seg_of.get((did or '').strip().lstrip('+'), IB_SEG_OTHER)
# Keyed (day, segIdx) so a segment filter is a sum over the segments the
# reader kept, and the unfiltered total is the sum over all of them - the
# same number the page printed before this split existed.
ib_by_day = collections.defaultdict(lambda: [0, 0, 0, 0])
# The same four buckets again, split by hour as well as day. Keyed off the
# SAME loop and the same bucket rule, so the hourly view can never disagree
# with the daily one: summing a day's 24 hours reproduces its ib row exactly.
#   (day, hour) -> [answered, agentMissed, queueWithin, queueAfter]
ib_by_hour = collections.defaultdict(lambda: [0, 0, 0, 0])

# ── Outbound (callback) by hour ────────────────────────────────────────
# "When do the calls we place actually get picked up?" The inbound grid
# answers it for calls coming IN; this is the same question pointed the
# other way, and it is a different shape: we choose when to dial, so a
# bad hour here is a scheduling decision rather than a staffing one.
#
# Scoped to the Lead Qualification campaign, which is the one being
# worked - the other campaigns dial different lists on different rhythms
# and averaging them together would hide exactly what this is for.
#
# Built in the SAME pass over the file: it is 66 MB, and a second read
# to answer a related question costs a minute of build time for nothing.
#   (day, hour) -> [dialled, answered]
OB_CAMPAIGN = 'Lead Qualification'
ob_by_hour = collections.defaultdict(lambda: [0, 0])
try:
    with open(SMARTFLO, encoding='utf-8', errors='replace') as fh:
        for r in csv.DictReader(fh):
            _dir = (r.get('call_direction') or '').strip()
            # The feed calls outbound rows 'callback' - there is no
            # 'outbound' direction in this export.
            if _dir == 'callback':
                _d = (r.get('call_date') or '').strip()
                _h = (r.get('hour_of_day') or '').strip()
                if (_d and _h.isdigit() and FROM <= _d[:7] <= TO
                        and (r.get('campaign_name') or '').strip()
                        == OB_CAMPAIGN):
                    _c = ob_by_hour[(_d, int(_h))]
                    _c[0] += 1
                    if (r.get('status') or '').strip() == 'answered':
                        _c[1] += 1
                continue
            if _dir != 'inbound':
                continue
            d = (r.get('call_date') or '').strip()
            if not d:
                continue
            m = d[:7]
            if not (FROM <= m <= TO):
                continue
            mt = (r.get('missed_type') or '').strip()
            if mt not in IB_BUCKETS:
                # An unexpected label must not vanish silently; count it as
                # answered or missed by the status, which is never blank.
                mt = ('Answered' if (r.get('status') or '') == 'answered'
                      else 'Agent Missed')
            _bi = IB_BUCKETS.index(mt)
            _sg = ib_seg_idx(r.get('did_number'))
            ib_by_day[(d, _sg)][_bi] += 1
            _hr = (r.get('hour_of_day') or '').strip()
            if _hr.isdigit() and 0 <= int(_hr) <= 23:
                ib_by_hour[(d, int(_hr), _sg)][_bi] += 1
except FileNotFoundError:
    pass

ib_days = sorted({d for d, _ in ib_by_day})
_ibdi = {d: i for i, d in enumerate(ib_days)}
# [dayIdx, segIdx, answered, agentMissed, queueWithin, queueAfter] - one
# row per day per segment that saw a call, so a day splits into up to
# seven rows instead of one. The page sums the segments it is showing.
ib_packed = [[_ibdi[d], sg] + v
             for (d, sg), v in sorted(ib_by_day.items()) if d in _ibdi]
# [dayIdx, hour, segIdx, answered, agentMissed, queueWithin, queueAfter].
# Sparse: only hours that actually saw a call.
ibh_packed = [[_ibdi[d], h, sg] + v
              for (d, h, sg), v in sorted(ib_by_hour.items()) if d in _ibdi]
# [dayIdx, hour, dialled, answered] over the SAME day index as inbound,
# so the two grids line up day for day. Days the campaign did not dial
# simply have no rows.
ob_days = sorted({d for d, _ in ob_by_hour})
_obdi = {d: i for i, d in enumerate(ob_days)}
obh_packed = [[_obdi[d], h] + v
              for (d, h), v in sorted(ob_by_hour.items())]
print('outbound hourly: %d day/hour cells, %d dialled, %d answered'
      % (len(obh_packed), sum(v[0] for v in ob_by_hour.values()),
         sum(v[1] for v in ob_by_hour.values())))
print('inbound volume: %d days, %d rows, %d calls'
      % (len(ib_days), len(ib_packed),
         sum(sum(v) for v in ib_by_day.values())))
print('inbound hourly: %d day/hour cells, %d calls'
      % (len(ibh_packed), sum(sum(v) for v in ib_by_hour.values())))

# ── Speed of first callback ─────────────────────────────
# A missed inbound call starts a clock; the first callback to that number
# stops it. Deliberately the SAME definition the Inbound Call Flow
# dashboard uses on its Callbacks tab - first miss to first callback, keyed
# on the NUMBER, not per episode - so the two pages cannot disagree. Dated
# by the first miss.
#
#   [dayIdx, waitSecs]        waitSecs = -1 when no callback ever followed
FN_LAD = 5
# (day, attemptIdx) -> [entered, connected, calledAgain, abandoned]
fn_agg = collections.defaultdict(lambda: [0, 0, 0, 0])
# The numbers behind two of those four counters, so the ladder's segments
# can open the way every other card on the page does. Only 'connected'
# and 'abandoned' are kept: those are the two a reader acts on, and
# holding all four would roughly double this payload for no use.
#
# Each entry is [number, attemptsMade, missMin, lastAttemptMin, queue]:
# enough for the drill-down to show what was tried and when without
# joining back to anything. Times are unix MINUTES - the box prints to
# the minute, and seconds would cost bytes on every row for no gain.
fn_who = collections.defaultdict(lambda: ([], []))
wl_recs = []
cb_recs = []
_miss = collections.defaultdict(list)
# (number, missTs) -> queue / auto-attendant the missed call landed in.
_msrc = {}
_cb = collections.defaultdict(list)
# (ts, connected) per callback, and the inbound calls we DID answer, so the
# funnel can tell a caller who was reached from one who was abandoned.
_cbok = collections.defaultdict(list)
_inok = collections.defaultdict(list)
try:
    with open(SMARTFLO, encoding='utf-8', errors='replace') as fh:
        for r in csv.DictReader(fh):
            n = phone_key(r.get('client_number'))
            t = parse((r.get('call_date') or '') + 'T' + (r.get('call_time') or ''))
            if not (n and t):
                continue
            d = (r.get('call_direction') or '').strip()
            if d == 'inbound' and (r.get('status') or '') != 'answered':
                _miss[n].append(t)
                # Where the call landed, for the funnel's drill-down.
                # 4,582 of 9,223 misses carry neither queue_name nor
                # campaign_name: every one of those is an after-hours or
                # out-of-queue auto-attendant hit, which is what the
                # Inbound Call Flow page labels them. Deriving it from
                # missed_type keeps the two pages saying the same thing
                # about the same call.
                _q = (r.get('queue_name') or '').strip()
                if not _q:
                    _mt_ = (r.get('missed_type') or '').strip()
                    _q = ('After-hours Auto Attendant'
                          if 'After Hours' in _mt_
                          else 'Auto Attendant' if _mt_ else '')
                _msrc[(n, t)] = _q
            elif d == 'callback':
                # Whether this dial actually CONNECTED, not just that it
                # was placed. A voicemail is a dial that reached nobody,
                # the same judgement the Inbound Call Flow page makes.
                _ok = ((r.get('status') or '') == 'answered' and
                       (r.get('call_type') or '').strip() != 'Voice Mail')
                _cb[n].append(t)
                _cbok[n].append((t, 1 if _ok else 0))
            elif d == 'inbound':
                # They rang US back and we picked up: reached, even though
                # no callback of ours connected.
                _inok[n].append(t)
except FileNotFoundError:
    pass

for n, ms in _miss.items():
    # v2 anchors on the LAST miss inside the window, not the first miss ever:
    # a number that was missed in June and again in October is an October
    # problem, and dating it to June also measures the gap from the wrong
    # call. Matching v2 here is what makes the two pages reconcile.
    inwin = [t for t in ms if FROM <= t.strftime('%Y-%m') <= TO]
    if not inwin:
        continue
    first = max(inwin)
    # Only callbacks AFTER that miss count - one placed before it answered
    # an earlier miss and says nothing about this one.
    cs = [t for t in _cb.get(n, []) if t > first]
    wait = int((min(cs) - first).total_seconds()) if cs else -1
    # Judged on when the MISS landed, not the callback: a call missed at
    # 9pm cannot be returned inside working hours, and scoring it against
    # the same clock as a 2pm miss would read as a failure that is really
    # a staffing fact.
    work = 1 if CB_WORK_FROM <= first.hour < CB_WORK_TO else 0
    cb_recs.append((first.strftime('%Y-%m-%d'), wait, work))

    # ── callback worklist ─────────────────────────────────────────────
    # The same numbers again, but keyed on the NUMBER so the Action tab
    # can open the actual list. A worklist whose cards cannot be clicked
    # through to a phone number is just four more figures.
    #   [number, missDay, attempts, reached, waitSecs]
    # reached: 1 if any callback connected, or they got through to us
    # themselves since the miss. waitSecs is -1 when never called back.
    _seq = [ok for t, ok in _cbok.get(n, []) if t > first]
    _rch = 1 if (any(_seq) or any(t > first for t in _inok.get(n, []))) else 0
    # ── reconnect ─────────────────────────────────────────────────────
    # Speed of first callback measures when we first TRIED. Reconnect
    # measures when we actually got them back on the phone, which is the
    # thing the caller experiences - a number dialled four minutes after
    # the miss and reached two days later was not a four-minute recovery.
    #
    # _rcw is seconds from the miss to the connecting call, and _rca is
    # which attempt connected (1-based), so the same figure can be read
    # as "how long" or "how many tries". Both are -1 when we never got
    # through, which keeps them out of the medians rather than scoring an
    # unreached number as instant.
    #
    # Counts a callback WE placed that connected, or the customer ringing
    # back in and being answered - either way contact was re-established.
    _rcw, _rca = -1, -1
    _conn = [t for t, ok in _cbok.get(n, []) if t > first and ok]
    _back = [t for t in _inok.get(n, []) if t > first]
    _hit = min(_conn + _back) if (_conn or _back) else None
    if _hit is not None:
        _rcw = int((_hit - first).total_seconds())
        # Attempt number counts the dials WE made up to and including the
        # connect. A customer who rang back before we reached them has no
        # attempt number - nothing of ours connected - so it stays -1.
        if _conn and min(_conn) == _hit:
            _rca = sum(1 for t in sorted(cs) if t <= _hit)
    # The miss itself and every callback after it, as unix MINUTES, so the
    # Action drill-down can show the same "previous attempt -> this
    # attempt -> elapsed" breakdown the outbound cards show. Minutes, not
    # seconds: the page prints to the minute and this rides on 7k rows.
    _mt = int(first.timestamp() // 60)
    _ats = [int(t.timestamp() // 60) for t in sorted(cs)]
    # `work` rides along so the reconnect view can honour the same
    # "Missed during" filter the first-callback table uses: without it
    # the two measures would answer different populations and could not
    # be read against each other.
    wl_recs.append((n, first.strftime('%Y-%m-%d'), len(_seq), _rch, wait,
                    _mt, _ats, _rcw, _rca, work))

    # ── callback funnel ───────────────────────────────────────────────
    # Walk this number's callback sequence and record the attempt it
    # stopped at. A caller enters attempt N only if they got that far
    # WITHOUT connecting, so each row's base is "still unreached here"
    # rather than "stopped after N calls" - the same walk the Inbound
    # Call Flow ladder makes, so the two pages agree.
    seq = sorted((t, ok) for t, ok in _cbok.get(n, []) if t > first)
    if seq:
        reached_other = any(t > first for t in _inok.get(n, []))
        day = first.strftime('%Y-%m-%d')
        _queue = _msrc.get((n, first), '')
        for i, (_t, ok) in enumerate(seq):
            b = min(i, FN_LAD - 1)
            # The 5+ row folds every later attempt in, so a caller is
            # counted there once: on their first 5th-or-later dial.
            if b == FN_LAD - 1 and i > FN_LAD - 1:
                if ok:
                    break
                continue
            g = fn_agg[(day, b)]
            w = fn_who[(day, b)]
            # What this caller looks like AT this rung: attempts made so
            # far (the dial they are on), and when the last one went out.
            _rec = [n, i + 1, _mt, int(_t.timestamp() // 60), _queue]
            g[0] += 1                      # entered this attempt
            if ok:
                g[1] += 1                  # connected here
                w[0].append(_rec)
                break
            if i + 1 < len(seq):
                g[2] += 1                  # dialled again
            elif reached_other:
                g[1] += 1                  # reached another way
                w[0].append(_rec)
            else:
                g[3] += 1                  # abandoned here
                w[1].append(_rec)

# Attempts 1-4 each get a row; the fifth folds in everything beyond it.
# (day, attemptIdx) -> [entered, connected, calledAgain, abandoned]
cb_days = sorted({d for d, _, _ in cb_recs})
_cdi = {d: i for i, d in enumerate(cb_days)}
cb_packed = [[_cdi[d], w, k_] for d, w, k_ in cb_recs]
# [dayIdx, attemptIdx, entered, connected, calledAgain, abandoned]
# [number, dayIdx, attempts, reached, waitSecs, missMin, [attemptMins],
#  reconnectSecs, reconnectAttempt, missedInWorkingHours].
# The number is kept as text: it is an identifier to read and dial, not an
# integer to do arithmetic on, and leading zeros matter.
# reconnectSecs/reconnectAttempt are -1 when we never got through; see the
# reconnect block above for why they are measured off the CONNECT rather
# than off the first dial.
wl_packed = [[n, _cdi[d], a, rc, w, mt, ats, rcw, rca, wk]
             for n, d, a, rc, w, mt, ats, rcw, rca, wk in wl_recs
             if d in _cdi]
print('callback worklist: %d numbers, %d never called back, %d unreached'
      % (len(wl_packed), sum(1 for r in wl_packed if not r[2]),
         sum(1 for r in wl_packed if not r[3])))
# [dayIdx, bucket, entered, connected, again, abandoned,
#  [connected rows], [abandoned rows]], each row being
#  [number, attemptsMade, missMin, lastAttemptMin, queue].
fn_packed = [[_cdi[d], b] + v + [fn_who[(d, b)][0], fn_who[(d, b)][1]]
             for (d, b), v in sorted(fn_agg.items())
             if d in _cdi]
_got = sorted(w for _, w, _ in cb_recs if w >= 0)
print('first callback: %d numbers missed, %d called back, median %d min'
      % (len(cb_recs), len(_got), (_got[len(_got) // 2] // 60) if _got else 0))

# ── Inbound Leads Over Time ───────────────────────────────────────────
# The answered inbound calls that carry a sales product, split by product
# and caller intent. Deliberately the SAME definition the Inbound Call Flow
# dashboard's "Leads Over Time" chart uses - answered only, product in
# AM/VO/OD - so the table and the chart cannot disagree. Verified against
# that chart's own data file: Oct 2026 reproduces at AM 914 / VO 802 /
# OD 670 over 25 days.
#
#   [dayIdx, prodIdx, intentIdx, count]
#
# Pre-aggregated per day x product x intent: shipping 25k call rows to
# answer a question only ever asked by day would cost megabytes.
# '(blank)' is 41% of answered inbound calls - product is simply not set
# on them. Dropping those was a default filter nobody asked for, so the
# bucket is carried and labelled instead.
LD_BLANK = '(blank)'
LD_PRODS = ['AM', 'VO', 'OD', LD_BLANK]
LD_INTENTS = ['New', 'Existing', 'Query']
LD_OTHER = 'Other'
ld_agg = collections.Counter()
try:
    with open(SMARTFLO, encoding='utf-8', errors='replace') as fh:
        for r in csv.DictReader(fh):
            if (r.get('call_direction') or '').strip() != 'inbound':
                continue
            if (r.get('status') or '').strip() != 'answered':
                continue
            pr = (r.get('product') or '').strip() or LD_BLANK
            if pr not in LD_PRODS:
                continue
            d = (r.get('call_date') or '').strip()
            if not d or not (FROM <= d[:7] <= TO):
                continue
            ct = (r.get('call_type') or '').strip()
            # Everything outside the three named intents goes to Other. In
            # this window that bucket is empty - a product is only ever
            # tagged alongside a real intent - and the column is dropped
            # below rather than shown permanently at zero.
            ld_agg[(d, pr, ct if ct in LD_INTENTS else LD_OTHER)] += 1
except FileNotFoundError:
    pass

ld_days = sorted({d for d, _, _ in ld_agg})
_ldi = {d: i for i, d in enumerate(ld_days)}
# Only the intents that actually occur, so the table never carries a column
# that is zero in every row.
LD_CTS = [c for c in LD_INTENTS + [LD_OTHER]
          if any(k[2] == c for k in ld_agg)]
ld_packed = [[_ldi[d], LD_PRODS.index(pr), LD_CTS.index(ct), n]
             for (d, pr, ct), n in sorted(ld_agg.items())]
print('inbound leads: %d days, %d calls'
      % (len(ld_days), sum(ld_agg.values())))

# ── Calls Leads Report ────────────────────────────────────────────────
# Leads created from an inbound call, by month and week, split by product.
# A different population from the tables above: sourced from calls, not
# scoped to an AM POC. Verified against the source view - August reproduces
# at 1,231 with six of seven products exact.
call_recs = []
for x in rows:
    if (x.get('Lead_Source') or '').strip().lower() != 'call':
        continue
    created = parse(x.get('Created_Time'))
    if not created:
        continue
    m = created.strftime('%Y-%m')
    if not (FROM <= m <= TO):
        continue
    prod = (x.get('Product') or '').strip()
    # The source pipeline drops product-less leads outright, so the view shows
    # seven products. One lead in this window has no product; match that.
    if not prod:
        continue
    iso = created.isocalendar()
    # Same four offsets the lead rows carry, so "Till date" can cut this
    # table at the same point in each period.
    _q = datetime.date(created.year, ((created.month - 1) // 3) * 3 + 1, 1)
    _fy = datetime.date(created.year if created.month >= 4 else created.year - 1,
                        4, 1)
    call_recs.append({
        'm': m,
        # ISO week, labelled by the Monday it starts, so weeks sort naturally
        'w': '%04d-W%02d' % (iso[0], iso[1]),
        'prod': prod,
        'work': 1 if WORK_FROM <= created.hour < WORK_TO else 0,
        'el': (created.day, iso[2],
               (created.date() - _q).days + 1,
               (created.date() - _fy).days + 1),
    })

c_months = sorted({r['m'] for r in call_recs}, reverse=True)
c_weeks  = sorted({r['w'] for r in call_recs})
c_prods  = sorted({r['prod'] for r in call_recs})
cmi = {m: i for i, m in enumerate(c_months)}
cwi = {w: i for i, w in enumerate(c_weeks)}
cpi = {p: i for i, p in enumerate(c_prods)}
# [month, week, product, inWorkingHours]
call_packed = [[cmi[r['m']], cwi[r['w']], cpi[r['prod']], r['work'],
                r['el'][0], r['el'][1], r['el'][2], r['el'][3]]
               for r in call_recs]

# ── Origa: what the AI agent actually did ─────────────────────────
# Its own call log, not the CRM's view of it. Zoho undercounts Origa badly -
# leads exist with three connected Origa calls and no AI flag at all - so
# this table is built from the export and joined to leads only to say which
# product was being called about.
ORIGA_STATUS = ['connected', 'dial_no_answer', 'voicemail', 'no_speech',
                'dial_failed', 'dial_busy', 'ended', 'error']
SENTIMENT = ['interested', 'future_interest', 'not_determined',
             'not_interested', 'invalid']

# phone -> product, and phone -> Origa's verdict on that lead. The verdict
# lives in Zoho (AI_Qualification), not in the call export, so it is joined
# on the number - 98% of the numbers Origa called carry one.
# Zoho writes the handover verdict two ways - it added the unprefixed
# 'Transferred to Human' in Nov 2026 alongside the older 'ATC ' form - and
# any value missing from this list used to kill the build on a KeyError.
# The list now fixes the DISPLAY ORDER only; ai_verds below appends anything
# new it finds, so a fresh Zoho value degrades to an extra column instead.
AI_VERDICTS = ['Qualified', 'ATC Transferred to Human', 'Transferred to Human',
               'Not_Qualified', 'Under Qualification']
prod_by_phone = {}
verdict_by_phone = {}
for x in rows:
    k = phone_key(x.get('Phone') or x.get('Mobile'))
    if not k:
        continue
    pr = (x.get('Product') or '').strip()
    if pr and k not in prod_by_phone:
        prod_by_phone[k] = pr
    v = (x.get('AI_Qualification') or '').strip()
    if v and k not in verdict_by_phone:
        verdict_by_phone[k] = v

# The lead behind a dialled number, so the Origa log can open into the leads
# it called. Keyed on phone, newest lead wins - the same number can carry
# more than one lead over time, and the AI was calling about the latest.
lead_by_phone = {}
for x in rows:
    k = phone_key(x.get('Phone') or x.get('Mobile'))
    c = parse(x.get('Created_Time'))
    if not (k and c):
        continue
    prev = lead_by_phone.get(k)
    if prev is None or c > prev[0]:
        lead_by_phone[k] = (c, x)

ai_recs = []
ai_seen = set()                       # same overlap problem as load_calls()
for f in sorted(glob.glob(ORIGA_GLOB)):
    with open(f, encoding='utf-8', errors='replace') as fh:
        for r in csv.DictReader(fh):
            t = parse(r.get('Call Start Time'))
            if not t:
                continue
            sig = (phone_key(r.get('Phone Number')), t,
                   (r.get('Status') or '').strip())
            if sig in ai_seen:
                continue
            ai_seen.add(sig)
            m = t.strftime('%Y-%m')
            if not (FROM <= m <= TO):
                continue
            k = phone_key(r.get('Phone Number'))
            try:
                dsec = int(r.get('Duration') or 0)
            except ValueError:
                dsec = 0
            _ld = lead_by_phone.get(k, (None, {}))[1]
            ai_recs.append({
                'm': m,
                'd': t.strftime('%Y-%m-%d'),
                'zid': (_ld.get('id') or ''),
                'auto': (_ld.get('LeadID_Auto') or ''),
                'co': (_ld.get('Company') or '').strip(),
                'qs': (_ld.get('Qualification_Status') or '').strip(),
                'st': (r.get('Status') or '').strip() or 'unknown',
                'se': (r.get('Interest Sentiment') or '').strip() or '(none)',
                'prod': prod_by_phone.get(k, '(unmatched)'),
                'hour': t.hour,
                'dur': dsec,
                'ph': k,
                'vd': verdict_by_phone.get(k, '(none)'),
            })

# The same calls from the live Analytics view, which runs ~2 days ahead
# of the hand-pulled exports. De-duped against them on the same
# (phone, time, status) signature, so the overlap collapses and only the
# newer tail is added.
try:
    _lp = {}
    with open(SRC, encoding='utf-8', errors='replace') as fh:
        for r in csv.DictReader(fh):
            _ph = phone_key(r.get('Phone') or r.get('Mobile'))
            if not _ph:
                continue
            for _key in ((r.get('id') or '').strip(),
                         (r.get('LeadID_Auto') or '').strip()):
                if _key:
                    _lp[_key] = _ph
    _added = 0
    with open(ORIGA_LIVE, encoding='utf-8-sig', errors='replace') as fh:
        for r in csv.DictReader(fh):
            ts = (r.get('callTs') or '').strip()
            if not ts:
                continue                       # a state change, not a call
            try:
                t = datetime.datetime.strptime(ts[:19], '%d/%m/%Y %H:%M:%S')
            except ValueError:
                continue
            m = t.strftime('%Y-%m')
            if not (FROM <= m <= TO):
                continue
            k = _lp.get((r.get('leadId') or '').strip(), '')
            st = (r.get('callStatus') or '').strip() or 'unknown'
            sig = (k, t, st)
            if sig in ai_seen:
                continue
            ai_seen.add(sig)
            try:
                dsec = int(r.get('callDuration') or 0)
            except ValueError:
                dsec = 0
            _ld = lead_by_phone.get(k, (None, {}))[1]
            ai_recs.append({
                'm': m,
                'd': t.strftime('%Y-%m-%d'),
                'zid': (_ld.get('id') or ''),
                'auto': (_ld.get('LeadID_Auto') or ''),
                'co': (_ld.get('Company') or '').strip(),
                'qs': (_ld.get('Qualification_Status') or '').strip(),
                'st': st,
                'se': (r.get('interestSentiment') or '').strip() or '(none)',
                'prod': prod_by_phone.get(k, '(unmatched)'),
                'hour': t.hour,
                'dur': dsec,
                'ph': k,
                'vd': verdict_by_phone.get(k, '(none)'),
            })
            _added += 1
    print('origa tab: %d live calls added' % _added)
except FileNotFoundError:
    print('origa tab: %s not found - manual exports only' % ORIGA_LIVE)

ai_months = sorted({r['m'] for r in ai_recs}, reverse=True)
ai_stats = [x for x in ORIGA_STATUS if any(r['st'] == x for r in ai_recs)]
ai_stats += sorted({r['st'] for r in ai_recs} - set(ai_stats))
ai_sents = [x for x in SENTIMENT if any(r['se'] == x for r in ai_recs)]
if any(r['se'] == '(none)' for r in ai_recs):
    ai_sents.append('(none)')
ai_prods = sorted({r['prod'] for r in ai_recs})
ai_verds = [v for v in AI_VERDICTS if any(r['vd'] == v for r in ai_recs)]
# Anything Zoho emits that AI_VERDICTS does not know about, in sorted order
# after the known ones, so an unlisted verdict never raises a KeyError.
ai_verds += sorted({r['vd'] for r in ai_recs}
                   - set(ai_verds) - {'(none)'})
if any(r['vd'] == '(none)' for r in ai_recs):
    ai_verds.append('(none)')
avi = {v: i for i, v in enumerate(ai_verds)}
ami = {m: i for i, m in enumerate(ai_months)}
asi = {x: i for i, x in enumerate(ai_stats)}
aei = {x: i for i, x in enumerate(ai_sents)}
api = {x: i for i, x in enumerate(ai_prods)}
ai_days = sorted({r['d'] for r in ai_recs}, reverse=True)
adi = {d: i for i, d in enumerate(ai_days)}
# Companies interned, as on the lead rows: the string repeats across calls.
ai_cos = sorted({r['co'] for r in ai_recs if r['co']})
aci = {c: i for i, c in enumerate(ai_cos)}
ai_qs = sorted({r['qs'] for r in ai_recs if r['qs']})
aqi = {q_: i for i, q_ in enumerate(ai_qs)}
# [month, status, sentiment, product, hour, durationSecs, verdict, phoneIdx,
#  day, zohoIdSuffix, leadIdSuffix, companyIdx, qualStatusIdx]
# phoneIdx lets the table count distinct leads, not calls, in the verdict
# columns - a lead dialled four times must not be counted four times.
ai_phones = sorted({r['ph'] for r in ai_recs if r['ph']})
aph = {p_: i for i, p_ in enumerate(ai_phones)}
ai_packed = [[ami[r['m']], asi[r['st']], aei[r['se']], api[r['prod']],
              r['hour'], r['dur'], avi[r['vd']], aph.get(r['ph'], -1),
              adi[r['d']],
              suffix(r['zid'], ID_PREFIX) if r['zid'] else -1,
              suffix(r['auto'], AUTO_PREFIX) if r['auto'] else -1,
              aci.get(r['co'], -1), aqi.get(r['qs'], -1)]
             for r in ai_recs]
print('origa: %d calls, %d months, %d statuses'
      % (len(ai_recs), len(ai_months), len(ai_stats)))


# ── Outreach ──────────────────────────────────────────────────────
# Resurrected leads the outreach team called again and qualified.
#
# The filter mirrors the Zoho view exactly:
#   (Lead Outreach OR Outreach Check OR Outreach Type = Manual)
#   AND Outreach Status = Qualified
# "Outreach Type" is Capacity_for_MR - the field was repurposed from a
# meeting-room capacity field and never renamed underneath.
#
# Dated by Resurrected_Date, which is what the Zoho pivot calls AM Date:
# Created_Time is useless here, since these leads were first created
# years ago (the oldest dates to 2017) and only resurrected recently.
#
# Handled = Allocate_Lead ticked AND the owner is no longer Vinayak. A
# lost lead sits with Vinayak; when outreach qualifies it, the flag is
# set and it moves to the sales team. Both halves are needed - the flag
# alone is true on 94% of these leads.
OUTREACH_FROM = '2026-06'

# Months that have closed are fixed at the figures the Zoho pivot showed
# on 10 Nov 2026 and are not recomputed. A lead handled in June can be
# re-lost afterwards, which returns it to Vinayak, so a live reading of
# a past month falls as time passes - Jun-Sep read ~100 high in total
# against the pivot while November matched exactly. Each month joins
# this table once it closes.
OUTREACH_FIXED = {
    '2026-06': (170, 167, 123, 106, 17),
    '2026-07': (185, 185, 148, 133, 15),
    '2026-08': (210, 209, 149, 134, 15),
    '2026-09': (229, 226, 146, 132, 14),
    '2026-10': (181, 177, 120, 117, 3),
}
# Visited and Booked were not in that pivot, so they are read live for
# every month including the closed ones. Both come from Dedicated_Stage:
# Subscribed reconciles exactly with a NEW_BOOKING in Booked_MY (32 of 32
# on the June-November window), so the stage field answers both without
# depending on a second export that the refresh does not pull.
OUTREACH_VISIT = ('Visit', 'Negotiation', 'Subscribed')
OUTREACH_BOOKED = ('Subscribed',)

# Allocate_Lead reaches leads_raw.csv only from the sync that added it,
# so older rows fall back to this one-off fetch of the same field.
_alloc = {}
try:
    with open('outreach_alloc.csv', encoding='utf-8-sig',
              errors='replace') as fh:
        for r in csv.DictReader(fh):
            i = (r.get('id') or '').strip()
            if i:
                _alloc[i] = ((r.get('Allocate_Lead') or '').strip(),
                             (r.get('Owner') or '').strip())
except FileNotFoundError:
    pass


def _seats(r):
    """Headcount, preferring the number field over the free-text range."""
    v = (r.get('Size_of_Team') or '').strip()
    try:
        return int(float(v))
    except ValueError:
        pass
    m = re.findall(r'\d+', (r.get('Team_Size') or '').strip())
    return int(m[-1]) if m else None


def _oblank():
    # total, qualified, handled, consultant, enterprise, visited, booked
    return [0, 0, 0, 0, 0, 0, 0]


_ocur = collections.defaultdict(_oblank)
_ocity = collections.defaultdict(lambda: collections.defaultdict(_oblank))
_obk = {}
for x in rows:
    if (x.get('Outreach_Status') or '').strip() != 'Qualified':
        continue
    if not ((x.get('Outreach') or '').strip().lower() == 'true'
            or (x.get('Outreach_Check') or '').strip().lower() == 'true'
            or (x.get('Capacity_for_MR') or '').strip() == 'Manual'):
        continue
    m = (x.get('Resurrected_Date') or '')[:7]
    if not (OUTREACH_FROM <= m <= TO):
        continue
    stage = (x.get('Dedicated_Stage') or '').strip()
    al, ow = (x.get('Allocate_Lead') or '').strip(), (x.get('Owner') or '')
    if not al:
        al, ow = _alloc.get((x.get('id') or '').strip(), ('', ''))
    handled = al.lower() == 'true' and 'vinayak' not in ow.lower()
    seat = _seats(x)
    city = (x.get('City_Preferred') or '').strip() or 'Not set'

    # The city rows are read live for every month; only the month totals
    # of a closed month come from OUTREACH_FIXED. A closed month's cities
    # therefore sum to slightly more than its frozen total.
    for a in (_ocur[m], _ocity[m][city]):
        a[0] += 1
        if (x.get('Qualification_Status') or '').strip() == 'Qualified':
            a[1] += 1
        if handled:
            a[2] += 1
            if seat is not None:
                a[3 if seat <= 20 else 4] += 1
        if stage in OUTREACH_VISIT:
            a[5] += 1
        if stage in OUTREACH_BOOKED:
            a[6] += 1
    if stage in OUTREACH_BOOKED:
        # Enough to open the lead in Zoho and recognise it in the list.
        # Both ids are stored with their shared prefix removed, the way
        # the lead rows do it - the drill panel puts D.idp back on. Store
        # them whole and it renders "myHQLSmyHQLS92110".
        _obk.setdefault(m, []).append([
            suffix((x.get('id') or '').strip(), ID_PREFIX),
            suffix((x.get('LeadID_Auto') or '').strip(), AUTO_PREFIX),
            (x.get('Company') or '').strip(),
            (x.get('Lead_Owner_Name') or x.get('Owner') or '').strip(),
            (x.get('Product') or '').strip(),
            city,
            (x.get('Resurrected_Date') or '')[:10]])

out_rows = []
for m in sorted(set(_ocur) | set(OUTREACH_FIXED), reverse=True):
    live = _ocur.get(m) or _oblank()
    if m in OUTREACH_FIXED:
        # Keep the pivot's five figures, take visited/booked from live.
        v = list(OUTREACH_FIXED[m]) + live[5:]
    else:
        v = live
    cities = sorted(((c, a) for c, a in _ocity.get(m, {}).items()),
                    key=lambda kv: -kv[1][0])
    out_rows.append([m] + v + [[[c] + a for c, a in cities],
                                 _obk.get(m, [])])
print('outreach: %d months, %d leads, %d handled, %d visited, %d booked'
      % (len(out_rows), sum(r[1] for r in out_rows),
         sum(r[3] for r in out_rows), sum(r[6] for r in out_rows),
         sum(r[7] for r in out_rows)))

payload = {
    'out': {'rows': out_rows},
    'ai': {
        'dims': {'month': ai_months, 'day': ai_days, 'status': ai_stats,
                 'sentiment': ai_sents, 'product': ai_prods,
                 'verdict': ai_verds, 'company': ai_cos, 'qual': ai_qs},
        'rows': ai_packed,
        'last': max((r['m'] for r in ai_recs), default=''),
    },
    'calls': {
        'dims': {'month': c_months, 'week': c_weeks, 'product': c_prods},
        'rows': call_packed,
    },
    'obh': {
        'days': ob_days,
        'campaign': OB_CAMPAIGN,
        'rows': obh_packed,
    },
    'ib': {
        'days': ib_days,
        'buckets': IB_BUCKETS,
        # Segment labels, indexed by the segIdx carried in rows/hours.
        'segs': IB_SEG_LABELS,
        'rows': ib_packed,
        'hours': ibh_packed,
    },
    'cb': {
        'days': cb_days,
        'rows': cb_packed,
        'funnel': fn_packed,
        'work': wl_packed,
        'lad': FN_LAD,
    },
    'did': {
        'names': did_names,
        'camps': did_camp_names,
        'rows': did_packed,
        # [didIdx, monthIdx, dayOfMonth, hour, out, outAns, in, inAns]
        'hours': hour_packed,
        # [didIdx, monthIdx, dayOfMonth, medianSecs, n] - median, never
        # mean: the
        # distribution is bimodal (most dials inside minutes, a long
        # overnight tail) and a mean reports neither mode.
        'first': first_packed,
        # The AI-vs-human benchmark, by attempt number so the comparison
        # is like-for-like. [attempt, dials, answered]; 8 means 8+.
        'att': {
            'sf': [[k] + v for k, v in sorted(sf_attempt.items())],
            'ai': [[k] + v for k, v in sorted(ai_attempt.items())],
        },
        # [monthIdx, dials, connected] - Origa has no DID, so it is its
        # own series rather than a row in the DID list.
        'ai': [[mi[m]] + v for m, v in sorted(ai_by_month.items())
               if m in mi],
    },
    'agents': {
        'names': agent_names,
        'rows': agent_packed,
        # [agentIdx, monthIdx, srcIdx, qualified, visited] - the lead
        # side only, so a Lead Source filter can narrow those columns.
        'src': [[_nm2agi[a], mi[m], si[sc], v[0], v[1], v[2]]
                for (a, m, sc), v in sorted(poc_vis_src.items())
                if a in _nm2agi and m in mi and sc in si],
    },
    'camp': {
        'names': camp_names,
        'cities': camp_cities,
        'rows': camp_packed,
    },
    'ld': {
        'days': ld_days,
        'prods': LD_PRODS,
        'cts': LD_CTS,
        'rows': ld_packed,
    },
    'tp': {
        'max': TP_MAX,
        'untouched': len(recs) - len(tp_recs),
        'rows': tp_packed,
    },
    'meta': {
        'built': datetime.datetime.now().strftime('%d %b %Y, %H:%M'),
        # Machine-readable too, so the page can say how long ago that
        # was rather than leaving the reader to work it out.
        'built_iso': datetime.datetime.now().isoformat(timespec='seconds'),
        # The freshest record in each feed. A page built an hour ago on
        # a feed that stopped last week is not fresh, and only this
        # tells them apart.
        'last_lead': max((r['m'] for r in recs), default=''),
        'last_call': max(ib_days) if ib_days else '',
        'last_ai': max((r['d'] for r in ai_recs), default=''),
        'window': '%s to %s' % (FROM, TO),
        'leads': len(recs),
        'qualified': sum(r['q'] for r in recs),
        'work': '%02d:00–%02d:00, every day' % (WORK_FROM, WORK_TO),
        'note': 'Grouped by Created Date. The Zoho view groups by an AM '
                'qualification date not present in this extract.',
    },
    'dims': {'month': months, 'week': weeks, 'day': days, 'poc': pocs, 'journey': journeys, 'ends': ends,
             'src': srcs, 'product': prods,
             'status': stats, 'lost': losts, 'junk': junks,
             'company': companies, 'route': routes,
             'reach': reaches, 'who': WHO},
    # Today's own position in each period, so "Till date" compares like
    # with like: every period cut at the point this one has reached.
    'today': (lambda d: {
        'month': d.day,
        'week': d.isocalendar()[2],
        'quarter': (d - datetime.date(d.year, ((d.month - 1) // 3) * 3 + 1, 1)).days + 1,
        'year': (d - datetime.date(d.year if d.month >= 4 else d.year - 1, 4, 1)).days + 1,
        'label': d.strftime('%d %b'),
    })(datetime.date.today()),
    'idp': {'zoho': ID_PREFIX, 'auto': AUTO_PREFIX},
    'rows': packed,
}
blob = json.dumps(payload, separators=(',', ':'))
open(OUT, 'w', encoding='utf-8').write(blob)
print('wrote %s  (%.2f MB, %d leads, %d qualified, %.2f%%)'
      % (OUT, len(blob)/1e6, len(recs), payload['meta']['qualified'],
         100*payload['meta']['qualified']/len(recs)))
print('months %d  weeks %d  pocs %d  sources %d  products %d'
      % (len(months), len(weeks), len(pocs), len(srcs), len(prods)))
print('  with a first response : %d (%.0f%%)'
      % (sum(1 for r in recs if r['frt'] >= 0),
         100*sum(1 for r in recs if r['frt'] >= 0)/len(recs)))
print('  in working hours      : %d (%.0f%%)'
      % (sum(r['work'] for r in recs),
         100*sum(r['work'] for r in recs)/len(recs)))
print('calls report: %d leads from inbound calls, %d weeks, %d products'
      % (len(call_recs), len(c_weeks), len(c_prods)))
