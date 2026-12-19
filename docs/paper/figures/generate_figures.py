"""
Generate Gambar 1 (arsitektur 5-layer + trust boundary) dan Gambar 2
(FSM siklus hidup + sequence diagram tokenisasi) untuk paper Kelompok 4.

Output: PDF (untuk LaTeX), PNG 300 dpi (untuk Word/Google Docs), SVG.
Jalankan:  python generate_figures.py
"""
from __future__ import annotations

import os
from matplotlib import pyplot as plt
from matplotlib.patches import FancyBboxPatch, FancyArrowPatch, Circle

HERE = os.path.dirname(os.path.abspath(__file__))

# ----------------------------------------------------------------------------
# Palet & utilitas
# ----------------------------------------------------------------------------
INK = "#1B1B1B"
MUTED = "#555555"
RED = "#B3261E"
BLUE_FILL, BLUE_EDGE = "#E4EEF9", "#2F5D8A"
ORANGE_FILL, ORANGE_EDGE = "#FDEBD7", "#B4601B"
GREEN_FILL, GREEN_EDGE = "#E2F0E4", "#2D6B3B"
GRAY_FILL, GRAY_EDGE = "#EFEFEF", "#6B6B6B"


def new_canvas(w_in: float, h_in: float):
    fig = plt.figure(figsize=(w_in, h_in), dpi=300)
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 100)
    ax.axis("off")
    return fig, ax


def rbox(ax, x, y, w, h, title, lines, fill, edge,
         title_size=7.2, body_size=5.8, lw=0.9, z=2):
    box = FancyBboxPatch(
        (x, y), w, h,
        boxstyle="round,pad=0.25,rounding_size=0.9",
        linewidth=lw, facecolor=fill, edgecolor=edge, zorder=z,
    )
    ax.add_patch(box)
    ax.text(x + 1.6, y + h - 1.5, title, fontsize=title_size, fontweight="bold",
            color=INK, ha="left", va="top", zorder=z + 1)
    if lines:
        ax.text(x + 1.6, y + h - 5.3, lines, fontsize=body_size, color=INK,
                ha="left", va="top", zorder=z + 1, linespacing=1.27)
    return box


def arrow(ax, p1, p2, color=INK, lw=0.85, style="-|>", ls="-", ms=7, z=4):
    a = FancyArrowPatch(
        p1, p2, arrowstyle=style, mutation_scale=ms, linewidth=lw,
        color=color, linestyle=ls, shrinkA=0, shrinkB=0, zorder=z,
        joinstyle="miter", capstyle="butt",
    )
    ax.add_patch(a)
    return a


def save(fig, stem):
    for ext in ("pdf", "png", "svg"):
        fig.savefig(os.path.join(HERE, f"{stem}.{ext}"), dpi=300,
                    facecolor="white", edgecolor="none", pad_inches=0.03,
                    bbox_inches="tight")
    plt.close(fig)


# ----------------------------------------------------------------------------
# GAMBAR 1 — Arsitektur 5 lapisan & trust boundary
# ----------------------------------------------------------------------------
def gambar1():
    fig, ax = new_canvas(7.4, 3.95)

    X, W = 8.0, 57.5          # kolom box: x = 8.0 .. 65.5
    ys = {"L1": 85.0, "L2": 68.0, "L3": 51.0, "L4": 26.0, "L5": 7.0}
    H = 13.0

    layers = [
        ("L1", "L1 · Presentasi — off-chain (tidak dipercaya)",
         "Vue 3 + TypeScript + Tailwind/shadcn-vue\n"
         "dashboard per peran: issuance, transfer, retire, audit trail",
         BLUE_FILL, BLUE_EDGE),
        ("L2", "L2 · Gateway & Identitas — off-chain",
         "Express 5 REST API + X.509 wallet manager\n"
         "x-wallet-id → sertifikat MSP · proposal bertanda tangan · log tx",
         BLUE_FILL, BLUE_EDGE),
        ("L3", "L3 · Authorized Oracle — off-chain (trusted relay)",
         "Node.js + Express · event listener @hyperledger/fabric-gateway\n"
         "OracleEngine: retry + backoff, fail-closed, anti-replay, audit log",
         ORANGE_FILL, ORANGE_EDGE),
        ("L5", "L5 · Registry Eksternal — off-chain (sumber kebenaran)",
         "Simulated Carbon Registry: REST API + PostgreSQL\n"
         "100 sertifikat sintetis · fault injection: timeout / HTTP 503",
         GRAY_FILL, GRAY_EDGE),
    ]
    for key, title, body, fill, edge in layers:
        rbox(ax, X, ys[key], W, H, title, body, fill, edge)

    # ---- L4 custom (Org1 | Org2 + TB4) -------------------------------------
    y4, h4 = ys["L4"], 21.0
    rbox(ax, X, y4, W, h4,
         "L4 · Permissioned Ledger — Hyperledger Fabric 2.5 (on-chain)",
         None, GREEN_FILL, GREEN_EDGE)
    ax.text(X + 1.6, y4 + h4 - 5.2,
            "Raft orderer · Fabric CA · CouchDB world state\n"
            "chaincode CarbonCredit + Baseline · endorsement policy",
            fontsize=5.0, color=MUTED, ha="left", va="top", linespacing=1.25, zorder=4)
    mid = X + W / 2
    ax.plot([mid, mid], [y4 + 2.4, y4 + h4 - 9.2], color=RED,
            linestyle=(0, (2.2, 1.6)), linewidth=0.8, zorder=5)
    ax.text(X + 1.6, y4 + h4 - 10.6,
            "Org1MSP\nRegulator + Oracle\nETS & atestasi",
            fontsize=5.4, ha="left", va="top", color=INK, zorder=6, linespacing=1.2)
    ax.text(mid + 1.6, y4 + h4 - 10.6,
            "Org2MSP\nDeveloper + Buyer\nOffset & pasar sekunder",
            fontsize=5.4, ha="left", va="top", color=INK, zorder=6, linespacing=1.2)
    ax.text(mid - 0.9, y4 + h4 - 12.2, "TB4", fontsize=5.4, color=RED,
            ha="right", va="center", fontweight="bold", zorder=6)

    # ---- Panah -------------------------------------------------------------
    # L1 -> L2
    arrow(ax, (34, ys["L1"]), (34, ys["L2"] + H))
    ax.text(35.2, (ys["L1"] + ys["L2"] + H) / 2, "REST/JSON", fontsize=5.6,
            ha="left", va="center", color=INK)
    ax.text(23.0, (ys["L1"] + ys["L2"] + H) / 2, "TB1", fontsize=5.6, color=RED,
            ha="center", va="center", fontweight="bold")
    ax.plot([27.0, 31.5], [83.0, 83.0], color=RED, lw=0.8, ls=(0, (2, 1.4)))

    # L2 <-> L4 (bus kiri)
    yL2 = ys["L2"] + 4.5
    yL4 = ys["L4"] + 10.5
    bx = 3.0
    ax.plot([bx, bx], [yL4, yL2], color=INK, lw=0.85, zorder=4)
    ax.plot([bx, X], [yL2, yL2], color=INK, lw=0.85, zorder=4)
    ax.plot([bx, X], [yL4, yL4], color=INK, lw=0.85, zorder=4)
    arrow(ax, (bx + 1.0, yL2), (X, yL2), ms=6)
    arrow(ax, (bx + 1.0, yL4), (X, yL4), ms=6)
    ax.text(5.7, 42.0, "gRPC + mTLS · submit/query", fontsize=5.0, rotation=90,
            ha="center", va="center", color=INK)
    ax.text(4.3, 64.5, "TB2", fontsize=5.6, color=RED, ha="left",
            va="center", fontweight="bold")
    ax.plot([2.0, 3.8], [62.6, 62.6], color=RED, lw=0.8, ls=(0, (2, 1.4)))

    # L4 -> L3 event, L3 -> L4 callback
    arrow(ax, (43, ys["L4"] + h4), (43, ys["L3"]))
    ax.text(44.2, 49.0, "ValidationRequested", fontsize=5.2, ha="left", va="center")
    arrow(ax, (56, ys["L3"]), (56, ys["L4"] + h4), color=ORANGE_EDGE)
    ax.text(57.2, 49.0, "fulfill / reject", fontsize=5.2, ha="left", va="center")

    # L3 <-> L5 (bus kanan)
    yL3 = ys["L3"] + 5.5
    yL5 = ys["L5"] + 7.5
    rx = 68.2
    ax.plot([rx, rx], [yL5, yL3], color=ORANGE_EDGE, lw=0.85, zorder=4)
    ax.plot([X + W, rx], [yL3, yL3], color=ORANGE_EDGE, lw=0.85, zorder=4)
    ax.plot([X + W, rx], [yL5, yL5], color=ORANGE_EDGE, lw=0.85, zorder=4)
    arrow(ax, (rx - 1.0, yL3), (X + W, yL3), color=ORANGE_EDGE, ms=6)
    arrow(ax, (rx - 1.0, yL5), (X + W, yL5), color=ORANGE_EDGE, ms=6)
    ax.text(70.2, 40.0, "HTTPS GET /certificates/:id · 200/404/503",
            fontsize=5.0, rotation=90, ha="center", va="center", color=INK)
    ax.text(67.0, 31.0, "TB3", fontsize=5.6, color=RED, ha="right",
            va="center", fontweight="bold")
    ax.plot([67.4, 69.0], [31.0, 31.0], color=RED, lw=0.8, ls=(0, (2, 1.4)))

    # ---- Legenda & catatan -------------------------------------------------
    ax.plot([74.0, 77.5], [9.5, 9.5], color=RED, lw=0.9, ls=(0, (2.2, 1.6)))
    ax.text(78.2, 9.5, "trust boundary (TB1–TB4)", fontsize=5.3, ha="left", va="center")
    ax.text(74.0, 3.8,
            "Mode evaluasi: gateway meneruskan\nValidationRequested ke Oracle via HTTP.",
            fontsize=5.0, ha="left", va="center", color=MUTED, linespacing=1.2)
    ax.text(X, 2.8,
            "Panah = aliran data, bukan aliran kepercayaan. L1–L3 dan L5 berjalan off-chain; "
            "L4 direplikasi pada peer Org1 dan Org2.",
            fontsize=5.2, ha="left", va="center", color=MUTED)

    save(fig, "gambar1-arsitektur")


# ----------------------------------------------------------------------------
# GAMBAR 2 — (a) FSM + (b) Sequence diagram
# ----------------------------------------------------------------------------
def state_box(ax, cx, cy, w, h, label, fill, edge, double=False, fs=5.8):
    if double:
        outer = FancyBboxPatch((cx - w / 2 - 0.7, cy - h / 2 - 0.7), w + 1.4, h + 1.4,
                               boxstyle="round,pad=0.15,rounding_size=0.8",
                               linewidth=0.7, facecolor="none", edgecolor=edge, zorder=2)
        ax.add_patch(outer)
    box = FancyBboxPatch((cx - w / 2, cy - h / 2), w, h,
                         boxstyle="round,pad=0.15,rounding_size=0.8",
                         linewidth=0.9, facecolor=fill, edgecolor=edge, zorder=3)
    ax.add_patch(box)
    ax.text(cx, cy, label, fontsize=fs, ha="center", va="center", zorder=4,
            fontweight="bold", linespacing=1.05)


def self_loop(ax, x, y, label, side=1, dy=-2.2, dx=2.2, color=INK, fs=4.9):
    """Self-message kecil pada lifeline sequence diagram."""
    ax.plot([x, x + side * dx, x + side * dx, x], [y, y, y + dy, y + dy],
            color=color, lw=0.75, zorder=5)
    arrow(ax, (x + side * dx * 0.55, y + dy), (x, y + dy), color=color, lw=0.75, ms=5)
    ax.text(x + side * (dx + 0.7), y + dy / 2, label, fontsize=fs,
            ha="left" if side > 0 else "right", va="center", color=INK,
            linespacing=1.18, zorder=6,
            bbox=dict(facecolor="white", edgecolor="none", pad=0.25))


def gambar2():
    fig, ax = new_canvas(7.4, 3.7)

    # Pemisah panel
    ax.plot([39.5, 39.5], [0, 100], color="#CCCCCC", lw=0.7)
    ax.text(1.0, 98.3, "(a)", fontsize=7.6, fontweight="bold", va="top")
    ax.text(40.8, 98.3, "(b)", fontsize=7.6, fontweight="bold", va="top")
    ax.text(6.8, 98.3, "Finite State Machine aset kredit", fontsize=6.6,
            fontweight="bold", va="top")
    ax.text(46.5, 98.3, "Sekuens tokenisasi request–callback Oracle",
            fontsize=6.6, fontweight="bold", va="top")

    # ---------------- (a) FSM ------------------------------------------------
    fill_state = {"P": "#FDF3E1", "I": BLUE_FILL, "O": BLUE_FILL,
                  "R": "#F7DEDB", "X": GRAY_FILL}
    edge_state = {"P": "#B4601B", "I": "#2F5D8A", "O": "#2F5D8A",
                  "R": "#9B2C24", "X": "#6B6B6B"}

    P = (12.0, 80.0)
    I = (30.0, 58.0)
    O = (30.0, 36.0)
    R = (12.0, 14.0)
    X = (12.0, 58.0)

    state_box(ax, *P, 13.0, 7.2, "PENDING", fill_state["P"], edge_state["P"])
    state_box(ax, *I, 13.0, 7.2, "ISSUED", fill_state["I"], edge_state["I"])
    state_box(ax, *O, 13.0, 7.2, "OWNED", fill_state["O"], edge_state["O"])
    state_box(ax, *R, 13.0, 7.2, "RETIRED", fill_state["R"], edge_state["R"], double=True)
    state_box(ax, *X, 13.0, 7.2, "REJECTED", fill_state["X"], edge_state["X"], double=True)

    # start
    ax.add_patch(Circle((2.6, 90.8), 0.6, facecolor=INK, edgecolor=INK, zorder=5))
    arrow(ax, (3.0, 90.4), (P[0] - 3.0, P[1] + 4.0))
    ax.text(4.6, 91.6, "requestIssuance", fontsize=5.2, ha="left", va="bottom")
    ax.text(4.6, 89.4, "[registryId lock bebas]", fontsize=4.8, ha="left",
            va="bottom", color=MUTED)

    # PENDING -> REJECTED
    arrow(ax, (P[0], P[1] - 4.0), (X[0], X[1] + 4.0))
    ax.text(13.0, 68.0, "rejectIssuance", fontsize=5.1, ha="left", va="center")
    ax.text(13.0, 65.8, "[fail-closed]", fontsize=4.8, ha="left", va="center", color=MUTED)

    # PENDING -> ISSUED
    arrow(ax, (P[0] + 5.2, P[1] - 3.0), (I[0] - 5.2, I[1] + 3.0))
    ax.text(23.0, 74.5, "fulfillIssuance", fontsize=5.1, ha="left", va="bottom")
    ax.text(23.0, 72.3, "[atestasi valid]", fontsize=4.8, ha="left", va="bottom", color=MUTED)

    # ISSUED -> OWNED
    arrow(ax, (I[0], I[1] - 4.0), (O[0], O[1] + 4.0))
    ax.text(31.2, 47.0, "transferCredit", fontsize=5.1, ha="left", va="center")
    ax.text(31.2, 44.8, "[caller = owner]", fontsize=4.8, ha="left", va="center", color=MUTED)

    # ISSUED -> RETIRED
    arrow(ax, (I[0] - 4.8, I[1] - 3.2), (R[0] + 4.8, R[1] + 3.4))
    ax.text(20.4, 39.6, "retireCredit", fontsize=5.1, ha="right", va="bottom")
    ax.text(20.4, 37.4, "[caller = owner]", fontsize=4.8, ha="right", va="bottom",
            color=MUTED)

    # OWNED -> RETIRED
    arrow(ax, (O[0] - 4.8, O[1] - 3.2), (R[0] + 4.8, R[1] + 3.4))
    ax.text(28.5, 24.5, "retireCredit", fontsize=5.1, ha="center", va="bottom")
    ax.text(28.5, 22.3, "[caller = owner]", fontsize=4.8, ha="center", va="bottom", color=MUTED)

    # OWNED self-loop
    lp = FancyArrowPatch((O[0] + 5.5, O[1] + 1.5), (O[0] + 5.5, O[1] - 1.5),
                         connectionstyle="arc3,rad=-1.7", arrowstyle="-|>",
                         mutation_scale=6, lw=0.8, color=INK, zorder=5)
    ax.add_patch(lp)

    # Keterangan terminal
    ax.text(R[0] + 0.2, 8.0, "terminal (absorbing)", fontsize=4.9, ha="center",
            va="center", color=RED)
    ax.text(X[0] + 0.2, 51.0, "terminal", fontsize=4.9, ha="center", va="center",
            color=MUTED)

    # ---------------- (b) Sequence -------------------------------------------
    actors = [
        (45.5, "Klien /\nGateway"),
        (58.0, "Chaincode\nCarbonCredit"),
        (74.0, "Authorized\nOracle"),
        (88.5, "Registry\nEksternal"),
    ]
    top = 86.5
    bottom = 9.0
    for x, name in actors:
        ax.plot([x, x], [top, bottom], color="#9A9A9A", lw=0.65, ls=(0, (2.2, 1.8)), zorder=1)
        ax.add_patch(FancyBboxPatch((x - 5.4, top + 1.1), 10.8, 5.4,
                                    boxstyle="round,pad=0.15,rounding_size=0.6",
                                    facecolor="white", edgecolor="#4A4A4A",
                                    linewidth=0.75, zorder=3))
        ax.text(x, top + 3.8, name, fontsize=5.0, ha="center", va="center",
                fontweight="bold", linespacing=1.05, zorder=4)

    cx, cc, co, cr = [a[0] for a in actors]

    def msg(y, x1, x2, label, ls="-", color=INK, fs=4.9):
        arrow(ax, (x1, y), (x2, y), color=color, ls=ls, lw=0.8, ms=6)
        ax.text((x1 + x2) / 2, y + 1.0, label, fontsize=fs, ha="center",
                va="bottom", color=INK, linespacing=1.12, zorder=6,
                bbox=dict(facecolor="white", edgecolor="none", pad=0.25))

    msg(80.0, cx, cc, "requestIssuance(reqId,\nregistryId, qty)")
    self_loop(ax, cc, 72.5, "lock REGISTRY_LOCK =\nPENDING", side=1, dx=2.0)
    msg(65.5, cc, co, "ValidationRequested (event)", color=ORANGE_EDGE)
    msg(59.0, co, cr, "GET /certificates/:id")
    msg(52.5, cr, co, "200 JSON | 404 | 503", ls=(0, (2.2, 1.6)), color=MUTED)
    self_loop(ax, co, 47.0, "validasi skema,\nstatus, instrumen,\nkuantitas", side=1, dx=2.0)

    # Cabang valid
    ax.text(41.0, 42.0, "alt [valid]", fontsize=4.8, fontweight="bold", color=GREEN_EDGE,
            ha="left", va="center")
    msg(39.0, co, cc, "fulfillIssuance(...,\nattestationExpiry)", color=GREEN_EDGE)
    self_loop(ax, cc, 31.0, "cek state PENDING,\nexpiry, payload →\nmint ISSUED", side=1, dx=2.0)
    msg(23.0, cc, cx, "CreditIssued", ls=(0, (2.2, 1.6)), color=GREEN_EDGE)

    # Cabang gagal
    ax.text(41.0, 18.0, "else [fail-closed]", fontsize=4.8, fontweight="bold", color=RED,
            ha="left", va="center")
    msg(15.0, co, cc, "rejectIssuance(requestId,\nreason)", ls=(0, (2.2, 1.6)), color=RED)
    msg(10.0, cc, cx, "IssuanceRejected", ls=(0, (2.2, 1.6)), color=RED)

    # Catatan MVCC
    ax.text(41.0, 3.6,
            "Dua request paralel untuk registryId yang sama: hanya satu commit; "
            "yang lain gagal MVCC_READ_CONFLICT.",
            fontsize=4.9, ha="left", va="center", color=INK,
            bbox=dict(facecolor="#FFF7E0", edgecolor="#D9B35A", linewidth=0.5, pad=1.4))

    save(fig, "gambar2-fsm-sequence")


if __name__ == "__main__":
    gambar1()
    gambar2()
    print("OK: gambar1-arsitektur & gambar2-fsm-sequence (pdf/png/svg) dibuat di", HERE)
