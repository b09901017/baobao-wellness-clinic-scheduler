# 逐像素驗證「用看的抄」出來的每一格（Abovee 預約清單、100% 左右的截圖）。
#
#   python pixel_verify.py calibrate --shots <截圖資料夾> --abovee <abovee-抄的.json> --work <工作目錄> [--shared <共用校正資料夾>]
#   python pixel_verify.py verify    --shots <截圖資料夾> --abovee <abovee-抄的.json> --work <工作目錄> --out <逐像素.json>
#                                    [--shared <共用校正資料夾>] [--vocab <候選字.json>]
#   python pixel_verify.py pick      --shots … --abovee … --work <工作目錄> --library <校正資料夾> --out <挑校正.json>
#                                    比例庫：每一格校正（`校正/` 本身與底下每個有 profile.json 的資料夾）拿日期那一欄試一次，
#                                    每一張挑吻合最多的那一格（九成以上才算）
#   calibrate 多兩個選項：--save-cell <校正資料夾> 成功就存成比例庫的新一格（字型-字級-列高），--cell-out <檔> 寫那一格的路徑
#
# 渲染、比對、校正全部用 pixel-exact-screenshot-extraction 那一支 skill 的 pxx（同一個 repo 裡）。這裡只多做三件事：
#
# 1. **不靠固定的欄位置找格子**。Abovee 的表格照那一頁的內容自動調欄寬，每一頁的欄位 x 都不一樣，而且大部分截圖沒有表頭。
#    所以一列切成一塊一塊有墨的區域，每一格「抄到的字」重畫之後在那一列裡找吻合的那一塊；找到的位置要照欄位的順序排
#    （同一個字串出現在兩欄時 —— 病歷號與實際扣課病歷號 —— 靠順序分）。
# 2. **抄錯的換一個**：抄的字對不上，就拿整個月同一欄出現過的字、加上 app 裡的名字與病歷號（`--vocab`）當候選再比一次。
#    剛好一個吻合才換，而且記下「抄的是什麼、像素說是什麼」。像素說了算 —— 候選從哪裡來不影響判準。
# 3. **預約狀態看徽章的顏色**：同一種狀態的徽章顏色要一樣、不同狀態要分得開，每一列的顏色要落在它抄的那一種。
#
# 另外一個免費的檢查：課程與預約來源之間（合併扣課、實際扣課病歷號、關係那三欄）有墨、抄本卻是空的 → 那一列不算驗證過。
#
# 校正（字型、字級、色調）存在工作目錄的 profile.json 與 lut.npy；`--shared` 給了就順便存一份到那裡，下個月同樣縮放的截圖直接沿用。
# 截圖裡的字會原樣出現在工作目錄的中間檔裡 —— 工作目錄一定要在 .local/ 底下。
import argparse, json, os, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
PXX = os.path.abspath(os.path.join(HERE, '..', '..', 'pixel-exact-screenshot-extraction', 'scripts'))

FIELDS = ['date', 'time', 'name', 'chartNo', 'course', 'merged', 'actualChartNo', 'relation', 'source', 'room', 'resource', 'cancelReason']
# 課程與預約來源之間只有這三欄（Abovee 的欄位順序）；其餘沒抄的欄（身份別、性別、電話、交通方式、車牌、東購、中心紀錄）不在這一段
DEDUCT = ['merged', 'actualChartNo', 'relation']
EXACT, CLOSE, LOCAL_OK = 1.1, 1.6, 2.0
PER_SHOT = {}
# 每張圖的表頭那一條（有拍到才有）：(y0, y1)。合併扣課那三欄照表頭的位置找（見 deduct_from()）
HEADERS = {}
# 會折成兩行的欄（2026-12-01 那一批：關係「兄弟姊妹」在窄欄裡折成「兄弟姊／妹」）
WRAP_FIELDS = ('merged', 'relation', 'source', 'room', 'resource')


def setup(work, shared):
    os.makedirs(work, exist_ok=True)
    os.environ['PXX_WORK'] = os.path.abspath(work)
    if shared:
        for f in ('profile.json', 'lut.npy'):
            src, dst = os.path.join(shared, f), os.path.join(work, f)
            if os.path.exists(src) and not os.path.exists(dst):
                shutil.copy(src, dst)
    sys.path.insert(0, PXX)
    sys.stdout.reconfigure(encoding='utf-8')


def clean(v):
    return '' if v is None or v == '-' else str(v).replace('??', '').strip()


# ---------- 切：一張圖 → 資料列 → 一塊一塊有墨的區域 ----------

def shot_rows(stem, n_expected):
    import numpy as np
    from pxx import grid, img
    a = img.load(stem).astype(np.int16)
    bands = [(y0, y1) for y0, y1 in grid.bands(a) if y1 - y0 + 1 >= 20]
    if not bands:
        return a, None, '切不出任何一列'
    med = float(np.median([y1 - y0 + 1 for y0, y1 in bands]))
    # 表頭先拿掉：每一頁都連表頭一起截時（2026-11 那一批），表頭跟資料列一樣高，下面那條「矮的先拿掉」拿不掉它。
    # 資料列左邊一定有狀態徽章（一整塊彩色，約 1,200 像素），表頭那裡只有字（ClearType 的彩邊，約 230）
    fills = [badge_fill(a, y0, y1) for y0, y1 in bands]
    medf = float(np.median(fills))
    while len(bands) > n_expected and fills[0] < 0.4 * medf:
        HEADERS[stem] = bands[0]
        bands, fills = bands[1:], fills[1:]
    while len(bands) > n_expected and fills[-1] < 0.4 * medf:
        bands, fills = bands[:-1], fills[:-1]
    # 多出來的先拿掉頭尾比較矮的（被截掉一半的列）
    while len(bands) > n_expected:
        top, bot = bands[0], bands[-1]
        ht, hb = top[1] - top[0] + 1, bot[1] - bot[0] + 1
        if min(ht, hb) >= 0.8 * med:
            break
        bands = bands[1:] if ht <= hb else bands[:-1]
    if len(bands) != n_expected:
        return a, None, '切出 %d 列，抄本是 %d 列' % (len(bands), n_expected)
    # 表頭：第一列資料上面緊貼著的那一條、沒有狀態徽章的（矮的表頭會被上面「矮的先拿掉」那一段拿掉，一樣要記）
    above = [(y0, y1) for y0, y1 in grid.bands(a) if y1 < bands[0][0] and y1 - y0 + 1 >= 12]
    if stem not in HEADERS and above and above[-1][1] >= bands[0][0] - 3 and badge_fill(a, *above[-1]) < 0.4 * medf:
        HEADERS[stem] = above[-1]
    return a, bands, None


def badge_fill(a, y0, y1, width=160):
    """一列最左邊那一段（鉛筆＋狀態徽章）有幾個亮的彩色像素。"""
    b = a[y0:y1 + 1, :width]
    chroma = b.max(axis=2) - b.min(axis=2)
    return int(((chroma > 60) & (b.max(axis=2) > 150)).sum())


def segments(a, y0, y1):
    """一列裡每一塊有墨的區域：(x0, x1, 觀測小塊（正規化到白底、裁好）, 原圖那一塊)。"""
    import numpy as np
    from pxx.conf import P
    from pxx.grid import norm_patch, trim
    band = a[y0:y1 + 1]
    bg = np.median(band.reshape(-1, 3), axis=0).astype(np.int16)
    diff = bg[None, None, :] - band
    ink = np.abs(diff).max(axis=2) > P['ink_th']
    colink = ink.any(axis=0)
    segs, s, last = [], None, -99
    for x in range(len(colink)):
        if colink[x]:
            if s is None:
                s = x
            elif x - last > P['col_gap']:
                segs.append((s, last)); s = x
            last = x
    if s is not None:
        segs.append((s, last))
    out = []
    for x0, x1 in segs:
        raw = diff[:, x0:x1 + 1]
        p = trim(norm_patch(raw, max(1, int(bg[0]))))
        if p is not None:
            out.append(dict(x0=x0, x1=x1, obs=p, region=band[:, x0:x1 + 1], lstrip=lstrip_colored(p)))
    return out, bg


def lstrip_colored(p):
    """那一塊最前面是彩色的圖示（名字前面的蛋糕）、中間空一段才是字 → 回字那一段；不是這種形狀回 None。"""
    import numpy as np
    from pxx.conf import P
    from pxx.grid import trim
    cols = (np.abs(p).max(axis=2) > P['ink_th']).any(axis=0)
    x = 0
    while x < p.shape[1] and cols[x]:
        x += 1
    if x == 0 or x >= p.shape[1] or not colored(p[:, :x]):
        return None
    while x < p.shape[1] and not cols[x]:
        x += 1
    return trim(p[:, x:]) if x < p.shape[1] else None


def colored(patch):
    """這一塊是不是彩色的東西（圖示、按鈕），不是黑字。
    **看整塊的平均色，不看每個像素**：ClearType 的黑字每個邊緣像素都偏紅或偏藍（中位數的色差 90～110，跟圖示一樣高），
    但紅邊藍邊互相抵掉，整塊平均是灰的（比例 0.0～0.15）；藍色按鈕、蛋糕圖示整塊平均是彩色的（0.9 以上）。"""
    import numpy as np
    from pxx.conf import P
    inkm = np.abs(patch).max(axis=2) > P['ink_th']
    if not inkm.any():
        return False
    v = patch[inkm].mean(axis=0)
    return float((v.max() - v.min()) / max(float(v.max()), 1.0)) > 0.5


# ---------- 畫：每個字串在 64 個起始位置（100% 縮放的版面單位是 1/64 px）上的不同樣子 ----------

def patterns(texts, phases_n=64):
    from pxx import synth
    from pxx.conf import phases
    from pxx.match import apply_lut
    texts = [t for t in dict.fromkeys(texts) if t]
    PH = phases(phases_n)
    res = {}
    per = 12
    groups = [texts[i:i + per] for i in range(0, len(texts), per)]
    outs = synth.render_many([[(t, p) for t in g for p in PH] for g in groups], tag='mev', keep=False) if groups else []
    for g, o in zip(groups, outs):
        for ti, t in enumerate(g):
            u = {}
            for x in o[ti * len(PH):(ti + 1) * len(PH)]:
                if x is None:
                    continue
                p = apply_lut(x['patch'])
                u[(p.shape, p.tobytes())] = p
            res[t] = list(u.values())
    return res


def match_seg(seg, pats):
    """一塊觀測對一個字串的所有樣子：(整格誤差, 區域誤差)。觀測比字串寬（名字後面黏著按鈕）時只比左邊那一段，
    但那一段後面要先空兩欄、剩下的要是彩色的（按鈕、圖示）—— 不然「SIS 6」會吻合「SIS 60」的前半。"""
    import numpy as np
    from pxx.conf import P
    from pxx.grid import trim
    from pxx.match import perr, local_err
    best = (999.0, 999.0)
    for o in [x for x in (seg['obs'], seg.get('lstrip')) if x is not None]:
        best = min(best, _match_obs(o, pats))
    return best


def _match_obs(o, pats):
    import numpy as np
    from pxx.conf import P
    from pxx.grid import trim
    from pxx.match import perr, local_err
    best = (999.0, 999.0)
    for s in pats:
        cands = []
        if abs(o.shape[1] - s.shape[1]) <= 1 and abs(o.shape[0] - s.shape[0]) <= 2:
            cands.append(o)
        elif o.shape[1] > s.shape[1] + 2:
            w = s.shape[1] + 1
            gap = np.abs(o[:, w:w + 2]).max(axis=2) > P['ink_th']
            rest = o[:, w + 2:]
            if not gap.any() and (rest.shape[1] == 0 or colored(rest) or not (np.abs(rest).max(axis=2) > P['ink_th']).any()):
                win = trim(o[:, :w])
                if win is not None:
                    cands.append(win)
        for c in cands:
            e = perr(c, s)
            if e < best[0]:
                best = (e, local_err(c, s)[1] if e < 999 else 999.0)
    return best


def lines_of(p):
    """一塊觀測切成一行一行（中間整條沒墨的像素列就是行距）；只有一行回 None。"""
    import numpy as np
    from pxx.conf import P
    from pxx.grid import trim
    rows = (np.abs(p).max(axis=2) > P['ink_th']).any(axis=1)
    out, y = [], 0
    while y < len(rows):
        if not rows[y]:
            y += 1; continue
        y0 = y
        while y < len(rows) and rows[y]:
            y += 1
        t = trim(p[y0:y])
        if t is not None:
            out.append(t)
    return out if len(out) >= 2 else None


def splits(text, k):
    """一個字串切成 k 段（每段至少一個字，頭尾的空白拿掉）—— 折行的每一種切法。"""
    if k == 1:
        return [[text]]
    out = []
    for i in range(1, len(text)):
        a = text[:i].rstrip()
        if not a:
            continue
        for rest in splits(text[i:].lstrip(), k - 1):
            if all(rest):
                out.append([a] + rest)
    return out


def wrapped_match(seg, text, pats):
    """折成好幾行的格子：每一種切法、每一行都要吻合（< EXACT、區域 ≤ LOCAL_OK）。回 (最差的整格誤差, 最差的區域誤差) 或 None。"""
    ls = lines_of(seg['obs'])
    if not ls:
        return None
    best = None
    for parts in splits(text, len(ls)):
        if not all(t in pats for t in parts):
            continue
        es = [_match_obs(o, pats[t]) for o, t in zip(ls, parts)]
        e, loc = max(x[0] for x in es), max(x[1] for x in es)
        if e < EXACT and loc <= LOCAL_OK and (best is None or e < best[0]):
            best = (e, loc)
    return best


def deduct_from(a, stem, segs, src_j):
    """合併扣課那三欄從哪個 x 開始：表頭上跟「預約來源」那一格對齊的那一塊往前數第三塊（合併扣課、實際扣課病歷號、關係）。
    2026-12-01 那一批的版面「中心紀錄」在課程與合併扣課中間，課程與預約來源之間有字不一定是漏抄。
    沒拍到表頭、或表頭對不起來回 None（照以前：課程與預約來源之間都算）。"""
    if stem not in HEADERS:
        return None
    y0, y1 = HEADERS[stem]
    hs, _ = segments(a, y0, y1)
    x = segs[src_j]['x0']
    h = next((i for i, g in enumerate(hs) if abs(g['x0'] - x) <= 3), None)
    if h is None or h < 3:
        return None
    return hs[h - 3]['x0'] - 3


# ---------- 徽章的顏色 ----------

def badge_color(seg):
    import numpy as np
    r = seg['region'].astype(np.int16)
    chroma = r.max(axis=2) - r.min(axis=2)
    # 徽章的底色：不是白字、也不是列的底色（白或淺灰）的那些像素。灰色的徽章也算得到
    m = (r.max(axis=2) < 225) | (chroma > 30)
    if m.sum() < 20:
        return None
    return [float(v) for v in np.median(r[m], axis=0)]


def check_badges(rows):
    """rows：[(key, 抄的狀態, 顏色)]。同一種狀態的顏色要聚在一起、不同狀態要分得開。"""
    import numpy as np
    by = {}
    for _, st, c in rows:
        if c is not None and st:
            by.setdefault(st, []).append(c)
    centers = {st: np.median(np.array(cs), axis=0) for st, cs in by.items()}
    out = {}
    for key, st, c in rows:
        if c is None or not st or st not in centers:
            out[key] = dict(ok=False, why='徽章沒有顏色或沒抄到狀態')
            continue
        d = {k: float(np.abs(np.array(c) - v).max()) for k, v in centers.items()}
        near = min(d, key=d.get)
        others = [v for k, v in d.items() if k != st]
        sep = min(others) if others else 999.0
        ok = near == st and d[st] <= 12 and sep >= 30
        out[key] = dict(ok=ok, dist=round(d[st], 1), nearestOther=round(sep, 1),
                        why=None if ok else ('顏色比較像「%s」' % near if near != st else '跟別種狀態的顏色太接近，分不出來'))
    return out, {k: [round(x) for x in v] for k, v in centers.items()}


# ---------- 校正 ----------

def anchors_from(shots, rows_by_shot, limit_shots=3):
    """校正用的錨點：前幾張圖的日期與時段（格式最確定、整欄都有）。位置照順序：徽章之後第一塊是日期、第二塊是時段。"""
    from pxx import img
    out = []
    for stem in list(rows_by_shot)[:limit_shots]:
        recs = rows_by_shot[stem]
        a, bands, why = shot_rows(stem, PER_SHOT.get(stem + '.png', len(recs)))
        if why:
            continue
        for r in recs:
            y0, y1 = bands[r['row'] - 1]
            segs, _ = segments(a, y0, y1)
            text_h = sorted(g['obs'].shape[0] for g in segs)[len(segs) // 2] if segs else 0
            texty = segs[1:] if segs and segs[0]['obs'].shape[0] >= 1.6 * text_h else segs
            if len(texty) >= 2 and len(clean(r['date'])) == 10 and len(clean(r['time'])) >= 11:
                out.append((texty[0]['obs'], clean(r['date'])))
                out.append((texty[1]['obs'], clean(r['time'])))
    return out


def pick_col_gap(recs_by_shot):
    """切錨點之前先挑欄間距（墨跡之間空幾個像素以上算兩欄）。還沒有校正時用的是預設的 10，
    而 2026-12-01 那一批（一頁 25 筆、縮得比 90% 小）日期與時段只隔 8px —— 兩格黏成一塊，
    錨點的寬度全錯，字級粗估離正確值很遠、每個字級都擬不出色調。
    判法：日期那一塊的寬度幾乎都一樣（≥ 九成在 ±1 以內），而且比時段那一塊窄（黏在一起時「時段」是下一欄的名字）。"""
    from pxx import conf
    first = conf.P['col_gap']
    for gap in dict.fromkeys([first, 6, 4]):
        conf.P['col_gap'] = gap
        A = anchors_from(None, recs_by_shot, limit_shots=1)
        d = [o.shape[1] for o, t in A if len(t) == 10]
        tm = [o.shape[1] for o, t in A if len(t) != 10]
        if not d or not tm:
            continue
        mode = max(set(d), key=d.count)
        if sum(abs(w - mode) <= 1 for w in d) >= 0.9 * len(d) and mode < sorted(tm)[len(tm) // 2]:
            if gap != first:
                print('欄間距 %d → %d（日期與時段黏在一起了）' % (first, gap), flush=True)
            return gap
    conf.P['col_gap'] = first
    return first


# Abovee 的字型不是固定的：2026-10 那兩批是 Noto Sans TC，2026-11-04 那一批換成微軟正黑體 UI（同樣 90% 縮放，
# 日期那一格寬 55→57、高 9→8）。校正先照 `--font` 試，對不上再試這幾個。
FONT_TRIES = ["'Noto Sans TC'", "'Microsoft JhengHei UI'", "'Microsoft JhengHei'"]


def cmd_calibrate(opt, recs_by_shot):
    """錨點＝前幾張圖的日期與時段。兩步：
    1. 粗：每個候選字型、字級從日期寬度估的 ±1.2（間隔 0.1），用**寬鬆比**（大小不必一樣）挑最像的字型與字級。
       以前只用 Noto 的寬度比估一個起點、再掃 ±0.4 —— 字型一換，起點就偏了，嚴格比每一個都是「大小對不上」，掃不出來。
    2. 細：那個字型、粗掃字級的 ±0.1（間隔 0.02），由近到遠每一個先擬色調再嚴格比，吻合最多的那個；全部吻合就停。
    **全部錨點吻合才算校正成功**，才存一份到 `--shared` —— 失敗的校正存過去，會蓋掉下個月本來可以直接用的那一份
    （2026-11-04 發生過一次）。起始位置只試 64 個（100% 縮放的版面單位是 1/64 px）。"""
    import contextlib, io
    import calibrate as cal
    from pxx import conf
    from pxx.conf import phases
    gap = pick_col_gap(recs_by_shot)
    conf.save(col_gap=gap)
    A = anchors_from(opt.shots, recs_by_shot, limit_shots=1)
    if len(A) < 6:
        A = anchors_from(opt.shots, recs_by_shot, limit_shots=3)
    if len(A) < 6:
        print('錨點太少（%d 個）：切不出日期與時段。照 pixel-exact-screenshot-extraction 的第 2 步手動校。' % len(A))
        return 1
    cal.anchors = lambda: A
    texts = sorted(set(t for _, t in A))
    widths = sorted(o.shape[1] for o, t in A if len(t) == 10)
    em0 = round(widths[len(widths) // 2] / 5.17, 1)   # 「2026-10-01」大約 5.17 em 寬（Noto Sans TC）
    fonts = [opt.font] + [f for f in FONT_TRIES if f != opt.font]
    print('錨點 %d 個（%d 種字串）；字級粗估 %.1f；試 %d 種字型' % (len(A), len(texts), em0, len(fonts)), flush=True)

    coarse = None
    for font in fonts:
        em = em0 - 1.2
        while em <= em0 + 1.2 + 1e-9:
            e = cal.score(A, cal.render(texts, phases(8), font=font, em=round(em, 2)), strict=False)
            m = float(sum(e)) / len(e)
            if coarse is None or m < coarse[0]:
                coarse = (m, font, round(em, 2))
            em += 0.1
    _, font, em_c = coarse
    print('粗：%s，字級 %.2f（寬鬆比 %.1f）' % (font, em_c, coarse[0]), flush=True)

    best = None
    tries = [round(em_c + d * 0.02, 2) for d in (0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5)]
    for em in tries:
        conf.save(font=font, em=em)
        with contextlib.redirect_stdout(io.StringIO()):
            rc = cal.cmd_lut([])
        if rc == 1:
            continue
        e = cal.score(A, cal.render(texts, phases()), strict=True)
        ok = sum(x < EXACT for x in e)
        print('  字級 %.2f：%d/%d 吻合' % (em, ok, len(A)), flush=True)
        if best is None or ok > best[0]:
            best = (ok, em)
        if ok == len(A):
            break
    if best is None:
        print('校正失敗：%s 每一個字級都擬不出色調。照 pixel-exact-screenshot-extraction 的第 2 步手動校。' % font)
        return 1
    ok, em = best
    conf.save(font=font, em=em, col_gap=min(gap, 6 if em < 11.5 else 10))   # 90% 縮放時欄跟欄比較近
    with contextlib.redirect_stdout(io.StringIO()):
        cal.cmd_lut([])
    print('細：%s，字級 %.2f，錨點 %d/%d 吻合' % (font, em, ok, len(A)), flush=True)
    if ok < len(A):
        print('校正沒有全部吻合 —— 不存到共用的校正資料夾。照 pixel-exact-screenshot-extraction 的第 2 步手動校。')
        return 1
    if opt.shared:
        os.makedirs(opt.shared, exist_ok=True)
        for f in ('profile.json', 'lut.npy'):
            shutil.copy(os.path.join(os.environ['PXX_WORK'], f), os.path.join(opt.shared, f))
        print('校正存了一份到 %s（下次同樣縮放的截圖直接用）' % opt.shared)
    if opt.save_cell:
        save_cell(opt, recs_by_shot, font, em, ok, len(A))
    return 0


FONT_NAMES = {"'Microsoft JhengHei UI'": '微軟正黑體UI', "'Microsoft JhengHei'": '微軟正黑體', "'Noto Sans TC'": 'NotoSansTC'}


def save_cell(opt, recs_by_shot, font, em, ok, n):
    """比例庫的新一格：`<校正>/<字型>-<字級>-列高<N>/`（profile.json、lut.npy、README.md 一行）。名字撞到別格就加 -2、-3。
    已經有的格子一個都不蓋。"""
    import datetime
    stem = list(recs_by_shot)[0]
    _, bands, _ = shot_rows(stem, PER_SHOT.get(stem + '.png', len(recs_by_shot[stem])))
    hs = sorted(y1 - y0 + 1 for y0, y1 in bands) if bands else [0]
    base = '%s-%.2f-列高%d' % (FONT_NAMES.get(font, font.strip("'" + '"').replace(' ', '')), em, hs[len(hs) // 2])
    name, k = base, 1
    while os.path.exists(os.path.join(opt.save_cell, name)):
        k += 1
        name = '%s-%d' % (base, k)
    cell = os.path.join(opt.save_cell, name)
    os.makedirs(cell)
    for f in ('profile.json', 'lut.npy'):
        shutil.copy(os.path.join(os.environ['PXX_WORK'], f), os.path.join(cell, f))
    with open(os.path.join(cell, 'README.md'), 'w', encoding='utf-8') as fh:
        fh.write('%s 從 %s 的 %s.png 校出來：%s、字級 %.2f、列高 %d、錨點 %d/%d 吻合\n' % (
            datetime.date.today().isoformat(), '/'.join(os.path.abspath(opt.abovee).replace(os.sep, '/').split('/')[-3:-1]), stem,
            FONT_NAMES.get(font, font), em, hs[len(hs) // 2], ok, n))
    if opt.cell_out:
        open(opt.cell_out, 'w', encoding='utf-8').write(cell)
    print('存成比例庫的新一格：%s' % name)


def library_cells(root):
    """比例庫的每一格：`校正/` 本身（有 profile.json 的話）與底下每一層有 profile.json 的資料夾。"""
    out = []
    for d, subs, files in os.walk(root):
        subs.sort()
        if 'profile.json' in files and 'lut.npy' in files:
            out.append(d)
    return out


def date_seg(segs):
    """一列裡日期那一塊：狀態徽章（比字高很多）後面第一塊。"""
    if not segs:
        return None
    text_h = sorted(g['obs'].shape[0] for g in segs)[len(segs) // 2]
    texty = segs[1:] if segs[0]['obs'].shape[0] >= 1.6 * text_h else segs
    return texty[0] if texty else None


def cmd_pick(opt, recs_by_shot):
    """比例庫裡每一格拿日期那一欄試（每個日期在 64 個起始位置上畫），每一張挑吻合最多的那一格。
    九成以上的列吻合才算那一格合；都不合的那幾張是 null（要重新校正）。"""
    import numpy as np
    from pxx import conf, match
    cells = library_cells(opt.library)
    dates = sorted({clean(r.get('date')) for recs in recs_by_shot.values() for r in recs if len(clean(r.get('date'))) == 10})
    res = []
    for cell in cells:
        prof = json.load(open(os.path.join(cell, 'profile.json'), encoding='utf-8'))
        conf.P.clear(); conf.P.update(conf.DEFAULTS); conf.P.update(prof)
        match._lut[0] = np.load(os.path.join(cell, 'lut.npy'))
        pats = patterns(dates)
        per = {}
        for stem, recs in recs_by_shot.items():
            a, bands, why = shot_rows(stem, PER_SHOT.get(stem + '.png', len(recs)))
            ok = 0
            for r in ([] if why else recs):
                y0, y1 = bands[r['row'] - 1]
                g = date_seg(segments(a, y0, y1)[0])
                d = clean(r.get('date'))
                if g is not None and d in pats and match_seg(g, pats[d])[0] < EXACT:
                    ok += 1
            per[stem + '.png'] = [ok, len(recs)]
        res.append(dict(dir=cell, font=prof.get('font'), em=prof.get('em'), perShot=per))
        print('  %s：%s' % (os.path.relpath(cell, opt.library), '、'.join('%s %d/%d' % (k, v[0], v[1]) for k, v in per.items())), flush=True)
    pick = {}
    for stem, recs in recs_by_shot.items():
        shot = stem + '.png'
        best = max(res, key=lambda c: c['perShot'][shot][0]) if res else None
        pick[shot] = best['dir'] if best and best['perShot'][shot][0] >= 0.9 * len(recs) else None
    json.dump(dict(cells=res, pick=pick), open(opt.out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    hit = sum(1 for v in pick.values() if v)
    print('比例庫 %d 格：%d 張找到合的那一格、%d 張要重新校正' % (len(cells), hit, len(pick) - hit))
    return 0


# ---------- 驗證 ----------

def cmd_verify(opt, recs_by_shot):
    from pxx import synth
    vocab_extra = json.load(open(opt.vocab, encoding='utf-8')) if opt.vocab else {}
    # 一張一張切
    shots = {}
    for stem, recs in recs_by_shot.items():
        a, bands, why = shot_rows(stem, opt.per_shot.get(stem + '.png', len(recs)))
        shots[stem] = dict(a=a, bands=bands, why=why, recs=recs)

    # 要畫的字：抄到的每一格＋每一欄的候選（整個月這一欄出現過的字＋--vocab）
    vocab = {f: set() for f in FIELDS}
    for recs in recs_by_shot.values():
        for r in recs:
            for f in FIELDS:
                v = clean(r.get(f))
                if v and '??' not in str(r.get(f)):
                    vocab[f].add(v)
    for f, words in vocab_extra.items():
        if f in vocab:
            vocab[f].update(w for w in words if w)
    texts = set()
    for recs in recs_by_shot.values():
        for r in recs:
            texts.update(clean(r.get(f)) for f in FIELDS)
    for words in vocab.values():
        texts.update(words)
    # 會折行的欄：抄到的字與那一欄的候選，每一種切成兩三行的切法也畫
    for recs in recs_by_shot.values():
        for r in recs:
            for f in WRAP_FIELDS:
                v = clean(r.get(f))
                for k in (2, 3):
                    for parts in splits(v, k) if len(v) >= k else []:
                        texts.update(parts)
    texts.discard('')
    print('要畫 %d 個不同的字串（每個 64 個起始位置）' % len(texts), flush=True)
    pats = patterns(sorted(texts))

    out_rows = []
    badge_rows = []
    for stem, s in shots.items():
        for i, r in enumerate(s['recs']):
            key = '%s#%d' % (r['src'], r['row'])
            rec = dict(src=r['src'], row=r['row'], cells={}, notes=[])
            out_rows.append(rec)
            if s['why']:
                rec['notes'].append(s['why'])
                for f in FIELDS:
                    if clean(r.get(f)):
                        rec['cells'][f] = dict(ok=False, value=clean(r.get(f)), why=s['why'])
                rec['cells']['status'] = dict(ok=False, value=clean(r.get('status')), why=s['why'])
                continue
            y0, y1 = s['bands'][r['row'] - 1]
            segs, _ = segments(s['a'], y0, y1)
            text_h = sorted(g['obs'].shape[0] for g in segs)[len(segs) // 2] if segs else 0
            badge = segs[0] if segs and segs[0]['obs'].shape[0] >= 1.6 * text_h else None
            badge_rows.append((key, clean(r.get('status')), badge_color(badge) if badge else None))
            cursor = badge['x1'] if badge else -1
            used = set()
            where = {}
            for f in FIELDS:
                seen = clean(r.get(f))
                if not seen and '??' not in str(r.get(f) or ''):
                    continue
                cand = [(j, g) for j, g in enumerate(segs) if g['x0'] > cursor and j not in used]
                res = best_in(cand, pats.get(seen, [])) if seen else None
                cell = dict(value=seen)
                wrap = None
                if not (res and res[1] < CLOSE and res[2] <= LOCAL_OK) and f in WRAP_FIELDS and seen:
                    wrap = next(((j, w) for j, g in cand for w in [wrapped_match(g, seen, pats)] if w), None)
                if res and res[1] < CLOSE and res[2] <= LOCAL_OK:
                    j, e, loc = res
                    cell.update(ok=True, err=round(e, 2), local=round(loc, 2), x=[segs[j]['x0'], segs[j]['x1']])
                elif wrap:
                    j, (e, loc) = wrap
                    cell.update(ok=True, wrapped=True, err=round(e, 2), local=round(loc, 2), x=[segs[j]['x0'], segs[j]['x1']])
                else:
                    # 抄的字對不上：同一欄的候選裡找剛好一個吻合的
                    alts = []
                    for w in sorted(vocab[f]):
                        if w == seen:
                            continue
                        rr = best_in(cand, pats.get(w, []))
                        if rr and rr[1] < EXACT and rr[2] <= LOCAL_OK:
                            alts.append((rr[1], w, rr))
                    alts.sort()
                    if len(alts) == 1 or (len(alts) > 1 and alts[1][0] - alts[0][0] >= 2):
                        e, w, (j, _, loc) = alts[0]
                        cell.update(ok=True, value=w, fixedFrom=str(r.get(f)), err=round(e, 2), local=round(loc, 2),
                                    x=[segs[j]['x0'], segs[j]['x1']])
                    else:
                        cell.update(ok=False, err=round(res[1], 2) if res else None,
                                    why='沒有吻合' if not alts else '有 %d 個候選都吻合，分不出來' % len(alts))
                if cell.get('ok'):
                    j = next(k for k, g in enumerate(segs) if g['x0'] == cell['x'][0])
                    used.add(j)
                    cursor = segs[j]['x1']
                    where[f] = j
                rec['cells'][f] = cell
            # 合併扣課那三欄：課程與預約來源之間有沒抄到的墨
            if 'course' in where and 'source' in where:
                lo = deduct_from(s['a'], stem, segs, where['source'])
                between = [j for j in range(where['course'] + 1, where['source']) if j not in used and (lo is None or segs[j]['x0'] >= lo)]
                if between:
                    rec['notes'].append('課程與預約來源之間有 %d 塊沒對到的字（合併扣課、實際扣課病歷號、關係那幾欄可能漏抄）' % len(between))
                    rec['deductInk'] = True
            rec['_segx'] = [g['x0'] for g in segs]
            # 日期、時段、姓名之間不該有別的東西
            order = [where.get(f) for f in ('date', 'time', 'name') if f in where]
            if len(order) == 3 and any(j not in used for j in range(order[0], order[2])):
                rec['notes'].append('日期與姓名之間有沒對到的字')
    for stem, s in shots.items():
        if not s['why']:
            missed_ink(s['a'], stem, [r for r in out_rows if os.path.splitext(r['src'])[0] == stem])
    for r in out_rows:
        r.pop('_segx', None)
    badges, centers = check_badges(badge_rows)
    for rec in out_rows:
        key = '%s#%d' % (rec['src'], rec['row'])
        if key in badges:
            rec['cells']['status'] = dict(value=None, **badges[key])
    # 日期這一欄每一列都有、格式又死：大部分對不上＝校正不合（縮放換了、字型換了），不是抄錯
    dates = [r['cells'].get('date') for r in out_rows if r['cells'].get('date')]
    if dates and sum(1 for c in dates if c.get('ok')) < 0.5 * len(dates):
        print('日期那一欄 %d 格只有 %d 格吻合 —— 校正不合這一批截圖（縮放或字型換了）。先跑 calibrate。' % (len(dates), sum(1 for c in dates if c.get('ok'))))
        return 3
    total = sum(len(r['cells']) for r in out_rows)
    ok = sum(1 for r in out_rows for c in r['cells'].values() if c.get('ok'))
    fixed = sum(1 for r in out_rows for c in r['cells'].values() if c.get('fixedFrom') is not None)
    result = dict(meta=dict(profile=json.load(open(os.path.join(os.environ['PXX_WORK'], 'profile.json'), encoding='utf-8')),
                            phases=64, exact=EXACT, close=CLOSE, local=LOCAL_OK, badgeColors=centers,
                            cells=total, ok=ok, fixed=fixed, stats=synth.stats() if hasattr(synth, 'stats') else None),
                  rows=out_rows)
    json.dump(result, open(opt.out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    bad_rows = [r for r in out_rows if not all(c.get('ok') for c in r['cells'].values()) or r.get('deductInk') or r.get('missedInk')]
    print('逐像素：%d/%d 格吻合（其中 %d 格抄錯、像素認出了正確的字）；%d 列有沒驗證過的格子' % (ok, total, fixed, len(bad_rows)))
    for r in bad_rows:
        bad = [f for f, c in r['cells'].items() if not c.get('ok')]
        print('  %s 第 %d 列：%s%s' % (r['src'], r['row'], '、'.join(bad), ('；' + '；'.join(r['notes'])) if r['notes'] else ''))
    return 0


def missed_ink(a, stem, rows):
    """有拍到表頭的那幾張：抄本空著、那一欄卻有字（漏抄）。抄本空著的格子本來不驗證 —— 預約來源漏抄「體驗」就會照正式課算。
    一欄在哪裡看表頭：每一塊字的左邊跟表頭那一欄的字對齊（Abovee 的欄位都靠左）。哪一欄是哪個欄位，
    看這一張吻合的格子落在哪一欄（多數決），不用讀表頭的字。只看抄的那幾欄；身份別、電話、中心紀錄這種不抄的欄不管。"""
    import collections
    if stem not in HEADERS:
        return
    y0, y1 = HEADERS[stem]
    hs = [g['x0'] for g in segments(a, y0, y1)[0]]
    col = lambda x: next((i for i, h in enumerate(hs) if abs(h - x) <= 3), None)
    votes = collections.defaultdict(collections.Counter)
    for r in rows:
        for f, c in r['cells'].items():
            if f in FIELDS and c.get('ok') and c.get('x'):
                h = col(c['x'][0])
                if h is not None:
                    votes[f][h] += 1
    at = {f: v.most_common(1)[0][0] for f, v in votes.items()}
    # 合併扣課那三欄是「預約來源」前面那三欄（大多數月份整欄空著，投不出票）
    if 'source' in at and at['source'] >= 3:
        for k, f in enumerate(DEDUCT):
            at.setdefault(f, at['source'] - 3 + k)
    for r in rows:
        segx = r.get('_segx') or []
        miss = [f for f, h in at.items() if f not in r['cells'] and any(abs(x - hs[h]) <= 3 for x in segx)]
        if miss:
            r['missedInk'] = miss
            r['notes'].append('抄本空著、截圖那一欄有字：%s' % '、'.join(miss))


def best_in(cand, pats):
    """在一列的那幾塊裡找最吻合的：(第幾塊, 整格誤差, 區域誤差)。吻合的有好幾塊時取最左邊的（欄位照順序）。"""
    if not pats:
        return None
    scored = []
    for j, g in cand:
        e, loc = match_seg(g, pats)
        scored.append((j, e, loc))
    if not scored:
        return None
    good = [x for x in scored if x[1] < EXACT]
    if good:
        return min(good, key=lambda x: x[0])
    return min(scored, key=lambda x: x[1])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['calibrate', 'verify', 'pick'])
    ap.add_argument('--shots', required=True)
    ap.add_argument('--abovee', required=True)
    ap.add_argument('--work', required=True)
    ap.add_argument('--shared')
    ap.add_argument('--out')
    ap.add_argument('--vocab')
    ap.add_argument('--font', default="'Noto Sans TC'")
    ap.add_argument('--library')
    ap.add_argument('--save-cell', dest='save_cell')
    ap.add_argument('--cell-out', dest='cell_out')
    opt = ap.parse_args()
    setup(opt.work, opt.shared)
    if opt.cmd == 'pick' and not (opt.library and opt.out):
        print('pick 要 --library 與 --out'); return 2
    if opt.cmd == 'verify' and not os.path.exists(os.path.join(opt.work, 'profile.json')):
        print('還沒有校正（工作目錄與 --shared 都沒有 profile.json）—— 先跑 calibrate。')
        return 3
    from pxx import img, synth
    data = json.load(open(opt.abovee, encoding='utf-8'))
    # 每張抄了幾列（去掉兩張重疊的之前）：切列照它，一列照 `row` 對回去
    opt.per_shot = (data.get('meta') or {}).get('rowsPerShot') or {}
    PER_SHOT.update(opt.per_shot)
    recs_by_shot = {}
    for r in data['rows']:
        recs_by_shot.setdefault(os.path.splitext(r['src'])[0], []).append(r)
    img.register([os.path.join(opt.shots, stem + '.png') for stem in recs_by_shot])
    try:
        if opt.cmd == 'calibrate':
            return cmd_calibrate(opt, recs_by_shot)
        if opt.cmd == 'pick':
            return cmd_pick(opt, recs_by_shot)
        if not opt.out:
            print('verify 要 --out'); return 2
        return cmd_verify(opt, recs_by_shot)
    finally:
        synth.clear_cache()


if __name__ == '__main__':
    sys.exit(main() or 0)
