"""分帳建房流程的 Playwright 瀏覽器測試（使用假 API 資料，不連真實資料庫）。"""

import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from decimal import ROUND_HALF_UP, Decimal
from playwright.sync_api import sync_playwright, expect


PORT = int(os.environ.get("E2E_PORT", "3105"))
BASE_URL = os.environ.get("BASE_URL", f"http://127.0.0.1:{PORT}")
SCREENSHOT_DIR = os.environ.get("SAVE_SCREENSHOTS", "")


MOCK_599_BILL = {
    "room": {"code": "TST599", "name": "蝦蝦兩人餐", "type": "bill", "status": "open"},
    "questions": [],
    "bill": {
        "members": [
            {"id": "m-a", "name": "甲", "isPayer": True, "roundUp": False, "canRoundUp": False, "paidAt": None, "amount": 299},
            {"id": "m-b", "name": "乙", "isPayer": False, "roundUp": False, "canRoundUp": False, "paidAt": None, "amount": 300},
        ],
        "items": [
            {
                "id": "i-1",
                "name": "白蝦",
                "price": 599,
                "splitMode": "equal",
                "shares": {"m-a": 299.5, "m-b": 299.5},
                "weights": {"m-a": 1, "m-b": 1},
            }
        ],
        "payerMemberId": "m-a",
        "serviceFeePct": 0,
        "payment": None,
        "subtotal": 599,
        "serviceFee": 0,
        "total": 599,
    },
}

MOCK_100_BILL = {
    "room": {"code": "TSTXYZ", "name": "火鍋聚餐", "type": "bill", "status": "open"},
    "questions": [],
    "bill": {
        "members": [
            {"id": "m-a", "name": "甲", "isPayer": True, "roundUp": False, "canRoundUp": False, "paidAt": None, "amount": 33},
            {"id": "m-b", "name": "乙", "isPayer": False, "roundUp": True, "canRoundUp": True, "paidAt": None, "amount": 34},
            {"id": "m-c", "name": "丙", "isPayer": False, "roundUp": False, "canRoundUp": True, "paidAt": None, "amount": 33},
        ],
        "items": [
            {
                "id": "i-1",
                "name": "鍋底",
                "price": 100,
                "splitMode": "equal",
                "shares": {"m-a": 33.33, "m-b": 33.33, "m-c": 33.33},
                "weights": {"m-a": 1, "m-b": 1, "m-c": 1},
            }
        ],
        "payerMemberId": "m-a",
        "serviceFeePct": 0,
        "payment": None,
        "subtotal": 100,
        "serviceFee": 0,
        "total": 100,
    },
}


def wait_for_server(url: str, timeout_sec: float = 45.0) -> None:
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2):
                return
        except Exception:
            time.sleep(0.5)
    raise RuntimeError(f"Server did not start at {url} within {timeout_sec}s")


def launch_browser(p):
    for channel in (None, "chrome", "msedge"):
        try:
            return p.chromium.launch() if channel is None else p.chromium.launch(channel=channel)
        except Exception:
            continue
    raise RuntimeError("No Chromium browser available")


def install_mock_routes(page, captured_payloads: list):
    def handle_route(route):
        req = route.request
        url = req.url
        if "/api/templates" in url:
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"templates": []}))
        elif "/api/rooms" in url and req.method == "POST":
            body = json.loads(req.post_data or "{}")
            captured_payloads.append(body)
            route.fulfill(
                status=201,
                content_type="application/json",
                body=json.dumps({
                    "room": {"code": "TSTXYZ", "name": body.get("name", ""), "type": "bill", "status": "open"},
                    "ownerKey": "mock-owner-key-1234567890",
                }),
            )
        elif "/api/rooms/TST599/manage" in url:
            route.fulfill(status=200, content_type="application/json", body=json.dumps(MOCK_599_BILL))
        elif "/api/rooms/TST599" in url:
            route.fulfill(status=200, content_type="application/json", body=json.dumps(MOCK_599_BILL))
        elif "/api/rooms/TSTXYZ/manage" in url:
            route.fulfill(status=200, content_type="application/json", body=json.dumps(MOCK_100_BILL))
        elif "/api/rooms/TSTXYZ" in url:
            route.fulfill(status=200, content_type="application/json", body=json.dumps(MOCK_100_BILL))
        else:
            route.continue_()

    page.route("**/api/**", handle_route)


ALIGN_JS = """() => {
  const bad = [];
  const edge = (el, side) => {
    if (el.tagName === "INPUT") return el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft);
    const range = document.createRange();
    range.selectNodeContents(el);
    const boxes = [...range.getClientRects()].filter((box) => box.width > 0);
    if (!boxes.length) return null;
    return side === "left" ? Math.min(...boxes.map((b) => b.left)) : Math.max(...boxes.map((b) => b.right));
  };
  const same = (where, side, cells) => {
    const found = cells.map((el) => [el.textContent, edge(el, side)]).filter(([, x]) => x !== null);
    const xs = found.map(([, x]) => x);
    if (xs.length && Math.max(...xs) - Math.min(...xs) > 1) bad.push([where, side, found]);
  };
  const lists = [...document.querySelectorAll("[data-list]")].filter((list) => !list.closest("[inert]"));
  for (const list of lists) {
    const cells = [...list.querySelectorAll("[data-col]")].filter(
      (el) => el.closest("[data-list]") === list && (el.textContent.trim() || el.tagName === "INPUT"));
    const label = list.getAttribute("aria-label") ?? list.textContent.slice(0, 20);
    same(label, "left", cells.filter((el) => el.dataset.col === "name"));
    for (const col of new Set(cells.map((el) => el.dataset.col)))
      if (col.startsWith("value")) same(label, "right", cells.filter((el) => el.dataset.col === col));
  }
  // 一列裡的名稱、小字和金額，中心在同一條水平線。名稱斷行的不比
  const middle = (el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const boxes = [...range.getClientRects()].filter((box) => box.width > 0);
    return boxes.length && Math.max(...boxes.map((b) => b.top)) - Math.min(...boxes.map((b) => b.top)) < 6
      ? (Math.min(...boxes.map((b) => b.top)) + Math.max(...boxes.map((b) => b.bottom))) / 2 : null;
  };
  for (const name of document.querySelectorAll("[data-list] span[data-col=name]")) {
    if (name.closest("[inert]") || name.closest("[aria-label=我的品項]")) continue;
    const row = name.parentElement.parentElement;
    const found = [name, ...row.querySelectorAll(":scope > [data-col], :scope > * > [data-col=tag]")]
      .map((el) => [el.textContent, middle(el)]);
    const ys = found.map(([, y]) => y).filter((y) => y !== null);
    if (found[0][1] !== null && Math.max(...ys) - Math.min(...ys) > 1) bad.push([name.textContent, "水平線", found]);
  }
  // 同一頁上，右邊沒有按鈕的清單，最後一欄也要在同一條線
  const outer = lists.filter((list) => list.dataset.list === "plain" && !list.closest("[role=dialog]")
    && !list.parentElement.closest("[data-list], [data-cat=preview]"));
  same("整頁", "right", outer.flatMap((list) => {
    const cells = [...list.querySelectorAll("[data-col^=value]")].filter(
      (el) => el.closest("[data-list]") === list && el.textContent.trim());
    const last = cells.map((el) => el.dataset.col).sort().at(-1);
    return cells.filter((el) => el.dataset.col === last);
  }));
  return bad;
}"""


def assert_aligned(page) -> None:
    """每個清單的名稱靠左同一條線，每一欄的金額靠右同一條線。"""
    assert page.locator("[data-list]").count() > 0, "這一頁沒有清單"
    bad = page.evaluate(ALIGN_JS)
    assert not bad, f"清單沒有對齊：{bad}"


def assert_apart(page, pressed) -> None:
    """確認視窗的按鈕不能疊在剛才按的位置上，不然連按兩下就直接確認了。"""
    dialog = page.locator(".modal-scrim[data-place] [role=dialog]")
    expect(dialog).to_be_visible()
    page.wait_for_timeout(400)
    for item in dialog.locator("button").all():
        box = item.bounding_box()
        apart = (box["y"] >= pressed["y"] + pressed["height"] or box["y"] + box["height"] <= pressed["y"]
                 or box["x"] >= pressed["x"] + pressed["width"] or box["x"] + box["width"] <= pressed["x"])
        assert apart, f"確認視窗的「{item.inner_text()}」疊在剛才按的按鈕上：{box} {pressed}"
    sheet = dialog.bounding_box()
    view = page.viewport_size
    assert sheet["y"] >= 0 and sheet["y"] + sheet["height"] <= view["height"] + 1, f"確認視窗超出畫面：{sheet}"


def click_to_confirm(page, button) -> None:
    """按下去會跳出確認視窗的按鈕。"""
    pressed = button.bounding_box()
    button.click()
    assert_apart(page, pressed)


def maybe_shot(page, filename: str) -> None:
    if not SCREENSHOT_DIR:
        return
    Path(SCREENSHOT_DIR).mkdir(parents=True, exist_ok=True)
    page.wait_for_timeout(300)
    page.screenshot(path=str(Path(SCREENSHOT_DIR) / filename), full_page=True)


def run_599_flow(browser) -> None:
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    captured = []
    install_mock_routes(page, captured)

    page.goto(f"{BASE_URL}/new", wait_until="networkidle")
    page.get_by_role("button", name="分帳").click()

    # Step 1: 品項
    expect(page.get_by_role("heading", name="品項")).to_be_visible()
    page.locator("#room-name").fill("蝦蝦兩人餐")
    page.get_by_label("品項名稱").fill("白蝦")
    page.get_by_label("品項價格").fill("599")
    page.get_by_role("button", name="新增").click()
    expect(page.get_by_text("白蝦")).to_be_visible()

    # 按下一步再按畫面上一頁，確認品項與房間名都還在
    page.get_by_role("button", name="下一步").click()
    expect(page.get_by_role("heading", name="名單")).to_be_visible()
    page.get_by_role("button", name="上一頁").click()
    expect(page.get_by_role("heading", name="品項")).to_be_visible()
    expect(page.locator("#room-name")).to_have_value("蝦蝦兩人餐")
    expect(page.get_by_text("白蝦")).to_be_visible()

    # Step 2: 名單
    page.get_by_role("button", name="下一步").click()
    page.get_by_label("新增名字").fill("甲")
    page.get_by_role("button", name="新增").click()
    page.get_by_label("新增名字").fill("乙")
    page.get_by_role("button", name="新增").click()
    expect(page.get_by_text("甲")).to_be_visible()
    expect(page.get_by_text("乙")).to_be_visible()

    # 按下一步再用瀏覽器返回鍵回名單，確認資料還在
    page.get_by_role("button", name="下一步").click()
    expect(page.get_by_role("heading", name="分帳")).to_be_visible()
    page.go_back()
    expect(page.get_by_role("heading", name="名單")).to_be_visible()
    expect(page.get_by_text("甲")).to_be_visible()
    expect(page.get_by_text("乙")).to_be_visible()

    # Step 3: 分帳（展開白蝦顯示 299.5 與 299.5）
    page.get_by_role("button", name="下一步").click()
    page.get_by_role("button", name="白蝦").click()
    expect(page.get_by_text("299.5")).to_have_count(2)
    assert_aligned(page)
    maybe_shot(page, "599-create-split.png")

    # Step 4: 確認明細（無人被捨去，不出現無條件進位）
    page.get_by_role("button", name="下一步").click()
    expect(page.get_by_role("heading", name="確認明細")).to_be_visible()
    expect(page.get_by_role("checkbox", name="無條件進位")).to_have_count(0)
    expect(page.get_by_text("299", exact=True)).to_be_visible()
    expect(page.get_by_text("300", exact=True)).to_be_visible()
    assert_aligned(page)
    maybe_shot(page, "599-create-confirm.png")

    # 房主頁展開白蝦顯示 299.5 與 299.5
    page.goto(f"{BASE_URL}/manage/TST599?k=mock-owner-key-1234567890", wait_until="networkidle")
    page.get_by_role("button", name="白蝦").click()
    expect(page.get_by_text("299.5")).to_have_count(2)
    assert_aligned(page)
    maybe_shot(page, "599-manage.png")

    # 付錢的人帳單頁（選乙）顯示 299.5 與合計 300
    page.goto(f"{BASE_URL}/r/TST599", wait_until="networkidle")
    page.get_by_role("radio", name="乙").click()
    expect(page.get_by_text("299.5", exact=True)).to_be_visible()
    expect(page.get_by_text("300", exact=True)).to_be_visible()
    assert_aligned(page)
    maybe_shot(page, "599-bill.png")

    context.close()
    print("PASS: 599/2 flow")


def run_100_flow(browser) -> None:
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    captured = []
    install_mock_routes(page, captured)

    page.goto(f"{BASE_URL}/new", wait_until="networkidle")
    page.get_by_role("button", name="分帳").click()

    # Step 1: 品項
    page.locator("#room-name").fill("火鍋聚餐")
    page.get_by_label("品項名稱").fill("鍋底")
    page.get_by_label("品項價格").fill("100")
    page.get_by_role("button", name="新增").click()
    page.get_by_role("button", name="下一步").click()

    # Step 2: 名單
    for name in ("甲", "乙", "丙"):
        page.get_by_label("新增名字").fill(name)
        page.get_by_role("button", name="新增").click()
    page.get_by_role("button", name="下一步").click()

    # Step 3: 分帳（33.33 x 3）
    page.get_by_role("button", name="鍋底").click()
    expect(page.get_by_text("33.33")).to_have_count(3)
    page.get_by_role("button", name="下一步").click()

    # Step 4: 確認明細
    expect(page.get_by_role("heading", name="確認明細")).to_be_visible()
    expect(page.get_by_role("button", name="差額處理")).to_be_visible()
    page.get_by_role("button", name="差額處理").click()
    persons = page.get_by_role("checkbox")
    expect(persons).to_have_count(2)

    # 付款人吸收（預設）：甲 34、乙 33、丙 33
    expect(page.get_by_role("radio", name="付款人吸收")).to_have_attribute("aria-checked", "true")

    # 補到沒有缺額：名單前面的乙多付，甲 33、乙 34、丙 33
    page.get_by_role("radio", name="補到沒有缺額").click()
    expect(persons.nth(0)).to_have_attribute("aria-checked", "true")
    expect(persons.nth(1)).to_have_attribute("aria-checked", "false")
    expect(page.get_by_text("34", exact=True)).to_be_visible()
    assert_aligned(page)
    maybe_shot(page, "100-create-confirm.png")

    # 無條件進位，會多付：乙丙各 34，甲 32
    page.get_by_role("radio", name="無條件進位，會多付").click()
    expect(persons.nth(0)).to_have_attribute("aria-checked", "true")
    expect(persons.nth(1)).to_have_attribute("aria-checked", "true")
    expect(page.get_by_text("32", exact=True)).to_be_visible()

    # 逐人改成只有丙多付：方式變成自訂
    persons.nth(0).click()
    expect(persons.nth(0)).to_have_attribute("aria-checked", "false")
    expect(persons.nth(1)).to_have_attribute("aria-checked", "true")
    expect(page.get_by_text("自訂")).to_be_visible()

    # 畫面上一頁再下一步，確認選擇還在
    page.get_by_role("button", name="上一頁").click()
    expect(page.get_by_role("heading", name="分帳")).to_be_visible()
    page.get_by_role("button", name="下一步").click()
    page.get_by_role("button", name="差額處理").click()
    expect(page.get_by_role("checkbox").nth(1)).to_have_attribute("aria-checked", "true")
    expect(page.get_by_role("checkbox").nth(0)).to_have_attribute("aria-checked", "false")

    # 瀏覽器返回鍵再前進，確認選擇還在
    page.go_back()
    expect(page.get_by_role("heading", name="分帳")).to_be_visible()
    page.go_forward()
    page.get_by_role("button", name="差額處理").click()
    expect(page.get_by_role("checkbox").nth(1)).to_have_attribute("aria-checked", "true")

    # 儲存並驗證 payload 帶出丙 roundUp: true
    page.get_by_role("button", name="儲存").click()
    page.wait_for_timeout(400)
    assert len(captured) == 1, f"Expected 1 POST /api/rooms call, got {len(captured)}"
    members = captured[0]["members"]
    assert members == [
        {"name": "甲"},
        {"name": "乙"},
        {"name": "丙", "roundUp": True},
    ], f"Unexpected members payload: {members}"

    # 房主頁展開鍋底顯示 33.33
    page.goto(f"{BASE_URL}/manage/TSTXYZ?k=mock-owner-key-1234567890", wait_until="networkidle")
    page.get_by_role("button", name="鍋底").click()
    expect(page.get_by_text("33.33")).to_have_count(3)
    assert_aligned(page)
    maybe_shot(page, "100-manage.png")

    # 付錢的人帳單頁（選乙）顯示 33.33 與合計 34
    page.goto(f"{BASE_URL}/r/TSTXYZ", wait_until="networkidle")
    page.get_by_role("radio", name="乙").click()
    expect(page.get_by_text("33.33", exact=True)).to_be_visible()
    expect(page.get_by_text("34", exact=True)).to_be_visible()
    assert_aligned(page)
    maybe_shot(page, "100-bill.png")

    # 已收到的人很多時，左邊的字不能被擠成直的
    many = json.loads(json.dumps(MOCK_100_BILL))
    for index in range(12):
        many["bill"]["members"].append({"id": f"m-{index}", "name": f"同學{index}", "isPayer": False, "roundUp": False,
                                        "canRoundUp": False, "paidAt": "2026-12-29T00:00:00Z", "amount": 0})
    context.unroute_all()
    context.route("**/api/**", lambda route: route.fulfill(json=many))
    page.unroute_all()
    page.set_viewport_size({"width": 360, "height": 740})
    page.goto(f"{BASE_URL}/r/{many['room']['code']}")
    received = page.get_by_role("region", name="已收到款項").get_by_text("已收到", exact=True)
    expect(received).to_be_visible()
    assert received.bounding_box()["height"] < 30, "「已收到」被擠成好幾行"
    context.close()
    print("PASS: 100/3 flow")


def run_batch_items_flow(browser) -> None:
    """品項批次刪除；分帳時好幾個品項一次分給好幾個人、一個人一次勾他的品項、全部清除。"""
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    captured = []
    install_mock_routes(page, captured)

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def checkbox(name):
        return page.get_by_role("checkbox", name=name, exact=True)

    def add_items(*items):
        for name, price in items:
            page.get_by_label("品項名稱").fill(name)
            page.get_by_label("品項價格").fill(price)
            button("新增").click()

    page.goto(f"{BASE_URL}/new?step=bill-items", wait_until="networkidle")
    page.get_by_label("房間名稱").fill("週五熱炒")
    add_items(("打錯", "1"), ("也打錯", "2"))

    dialog = page.get_by_role("dialog")
    click_to_confirm(page, button("全部清除"))
    dialog.get_by_role("button", name="取消").click()
    expect(page.get_by_text("也打錯")).to_be_visible()
    button("全部清除").click()
    dialog.get_by_role("button", name="全部清除").click()
    expect(page.get_by_text("沒有品項")).to_be_visible()

    add_items(("合菜", "900"), ("湯", "300"), ("啤酒", "240"), ("可樂", "60"), ("多打的", "5"))
    button("選取").click()
    expect(button("刪除")).to_be_disabled()
    page.get_by_role("checkbox", name="多打的").click()
    button("刪除").click()
    expect(page.get_by_text("多打的")).to_have_count(0)
    button("選取").click()
    button("全選").click()
    expect(button("取消全選")).to_be_visible()
    button("取消").click()
    button("下一步").click()
    for name in ("阿志", "小安", "小美"):
        page.get_by_label("新增名字").fill(name)
        page.get_by_label("新增名字").press("Enter")
    button("下一步").click()
    expect(page.get_by_role("heading", name="分帳")).to_be_visible()

    # 全部清除只清誰分到什麼，品項都在；沒分完按下一步會停在還沒分的品項
    button("全部清除").click()
    expect(page.get_by_text("沒人")).to_have_count(4)
    button("下一步").click()
    expect(page.get_by_role("button", name="合菜 沒人")).to_have_attribute("aria-expanded", "true")
    expect(page.get_by_text("至少要有一個人").first).to_be_visible()

    # 好幾個品項一次分給好幾個人，沒動到的人維持原樣
    button("選取").click()
    for name in ("合菜", "湯"):
        checkbox(name).click()
    click_to_confirm(page, button("分配"))
    for name in ("阿志", "小安"):
        dialog.get_by_role("checkbox", name=name).click()
    dialog.get_by_role("button", name="套用").click()
    expect(page.get_by_text("2 人")).to_have_count(2)
    for name in ("合菜", "啤酒"):
        checkbox(name).click()
    button("分配").click()
    expect(dialog.get_by_role("checkbox", name="阿志")).to_have_attribute("aria-checked", "mixed")
    dialog.get_by_role("checkbox", name="小美").click()
    dialog.get_by_role("button", name="套用").click()

    # 份數直接打負數或太大，停在 0 和 99。比例不同的品項一起選，沒動到的人顯示「—」
    def ratio(member):
        return dialog.get_by_role("textbox", name=f"{member} 份數")

    checkbox("湯").click()
    button("分配").click()
    dialog.get_by_role("button", name="平分").click()
    ratio("阿志").fill("-1")
    ratio("小安").fill("120")
    dialog.get_by_role("button", name="套用").click()
    expect(page.get_by_role("heading", name="分帳")).to_be_visible()
    for name in ("合菜", "湯"):
        checkbox(name).click()
    button("分配").click()
    expect(dialog.get_by_role("button", name="按比例")).to_be_visible()
    expect(ratio("小安")).to_have_value("—")
    ratio("小安").click()
    ratio("小安").blur()
    expect(ratio("小安")).to_have_value("—")
    dialog.get_by_role("button", name="取消").click()
    checkbox("合菜").click()
    button("分配").click()
    expect(ratio("小安")).to_have_value("99")
    assert_aligned(page)
    dialog.get_by_role("button", name="按比例").click()
    dialog.get_by_role("button", name="套用").click()

    # 啤酒、可樂讓大家認領，先幫小安填 2 瓶
    for name in ("啤酒", "可樂"):
        checkbox(name).click()
    assert_aligned(page)
    button("開放認領").click()
    button("取消").click()
    page.get_by_role("button", name="啤酒").click()
    page.get_by_role("textbox", name="啤酒 數量").fill("6")
    page.get_by_role("textbox", name="啤酒 小安 份數").fill("2")
    assert_aligned(page)

    # 點一個人，一次勾他的品項
    button("依名單").click()
    page.get_by_role("button", name="小美").click()
    expect(checkbox("小美 合菜")).to_be_checked()
    checkbox("小美 湯").click()
    page.get_by_role("button", name="阿志").click()
    button("阿志 全選").click()
    button("阿志 取消全選").click()
    checkbox("阿志 合菜").click()
    assert_aligned(page)

    button("下一步").click()
    expect(page.get_by_text("含未認領 220")).to_be_visible()
    button("儲存").click()
    page.wait_for_url("**step=share**")

    items = {item["name"]: item for item in captured[0]["items"]}
    assert list(items) == ["合菜", "湯", "啤酒", "可樂"], items
    weights = {name: item["weights"] for name, item in items.items()}
    assert weights == {"合菜": [1, 1, 1], "湯": [0, 1, 1], "啤酒": [0, 2, 0], "可樂": [0, 0, 0]}, items
    assert [items[name].get("claimable") for name in items] == [None, None, True, True], items
    assert [items[name].get("quantity") for name in items] == [None, None, 6, 1], items
    context.close()
    print("PASS: batch items flow")


def run_claim_flow(browser) -> None:
    """選完身分後選自己的品項，各選幾個，改認領後退回帳單，收款後不能再改。"""
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    claims = {"i-beer": {"m-c": 1}, "i-cola": {}}
    prices = {"i-beer": ("啤酒", 240, 6), "i-cola": ("可樂", 60, 1)}
    paid = set()
    sent = []
    slow = {"ms": 0}

    def handle(route):
        req = route.request
        if req.method == "PUT":
            assert "x-vote-token" not in req.headers, "認領不能帶投票代號"
            page.wait_for_timeout(slow["ms"])
            wanted = {claim["itemId"]: claim["count"] for claim in req.post_data_json["claims"]}
            sent.append((req.url.split("/api/")[1], wanted))
            for item_id, count in wanted.items():
                claims[item_id]["m-b"] = count
            route.fulfill(json={"status": "ok"})
            return
        members = [("m-a", "阿志"), ("m-b", "小安"), ("m-c", "小美")]
        items = []
        for item_id, (name, price, quantity) in prices.items():
            weights = {m: claims[item_id].get(m, 0) for m, _ in members}
            total = max(quantity, sum(weights.values()))
            left = {"m-a": total - sum(weights.values())}
            items.append({
                "id": item_id, "name": name, "price": price, "splitMode": "ratio",
                "claimable": True, "quantity": quantity, "weights": weights,
                "shares": {m: price * (weights[m] + left.get(m, 0)) / total for m, _ in members},
            })
        route.fulfill(json={
            "room": {"code": "TSTCMA", "name": "週五熱炒", "type": "bill", "status": "open"},
            "questions": [],
            "bill": {
                "members": [
                    {"id": m, "name": name, "isPayer": m == "m-a", "roundUp": False, "canRoundUp": False,
                     "paidAt": "2026-12-29T00:00:00Z" if m in paid else None,
                     "amount": sum(item["shares"][m] for item in items)}
                    for m, name in members
                ],
                "items": items, "payerMemberId": "m-a", "serviceFeePct": 0, "payment": None,
                "subtotal": 300, "serviceFee": 0, "total": 300,
            },
        })

    page.route("**/api/**", handle)
    title = page.get_by_role("heading", name="我的品項")
    edit = page.get_by_role("button", name="啤酒 認領")
    beer = page.get_by_role("checkbox", name="啤酒")
    done = page.get_by_role("button", name="下一步")

    page.goto(f"{BASE_URL}/r/TSTCMA", wait_until="networkidle")
    page.get_by_role("radio", name="小安").click()
    expect(title).to_be_visible()
    expect(beer).not_to_be_checked()
    beer.click()
    count = page.get_by_role("group", name="啤酒 個數")
    expect(count.get_by_role("status")).to_have_text("1")
    page.get_by_role("button", name="增加啤酒 個數").click()
    expect(count.get_by_role("status")).to_have_text("2")
    expect(page.get_by_text("80", exact=True)).to_be_visible()
    # 減到 0 等於沒選，再勾回來是 1 個
    page.get_by_role("button", name="減少啤酒 個數").click()
    page.get_by_role("button", name="減少啤酒 個數").click()
    expect(beer).not_to_be_checked()
    # 還沒按下一步就重新整理，仍然停在這一步
    page.reload(wait_until="networkidle")
    expect(title).to_be_visible()
    beer.click()
    page.get_by_role("button", name="增加啤酒 個數").click()
    done.click()
    expect(edit).to_be_visible()
    expect(page.get_by_text("認領 2 個")).to_be_visible()
    expect(page.get_by_text("3 個未認領")).to_be_visible()
    assert sent == [("rooms/TSTCMA/members/m-b/claims", {"i-beer": 2})], sent

    # 從帳單改完會退回帳單，再按上一頁是我的品項，再上一頁是選身分
    edit.click()
    page.get_by_role("button", name="全選").click()
    expect(page.get_by_role("checkbox", name="可樂")).to_be_checked()
    expect(count.get_by_role("status")).to_have_text("2")
    assert_aligned(page)
    page.get_by_role("button", name="取消全選").click()
    expect(beer).not_to_be_checked()
    beer.click()
    page.get_by_role("button", name="增加啤酒 個數").click()
    page.get_by_role("checkbox", name="可樂").click()
    done.click()
    expect(edit).to_be_visible()
    expect(page.get_by_text("已認領")).to_be_visible()
    # 只送有改的，啤酒清掉又選回 2 個等於沒改
    assert sent[-1][1] == {"i-cola": 1}, sent
    page.go_back()
    expect(title).to_be_visible()
    page.go_back()
    expect(page.get_by_role("radiogroup", name="選擇身分")).to_be_visible()
    assert_aligned(page)

    # 儲存還沒完成就退回去，留在選身分，不會被帶到帳單
    picker = page.get_by_role("radiogroup", name="選擇身分")
    page.get_by_role("radio", name="小安").click()
    slow["ms"] = 600
    done.click()
    page.go_back()
    page.wait_for_timeout(1200)
    expect(picker).to_be_visible()
    slow["ms"] = 0

    # 選過身分的人重新打開連結，改完認領後，上一頁仍然回到選身分
    page.goto("about:blank")
    page.goto(f"{BASE_URL}/r/TSTCMA", wait_until="networkidle")
    edit.click()
    done.click()
    expect(edit).to_be_visible()
    page.get_by_role("button", name="上一頁").click()
    expect(picker).to_be_visible()
    page.get_by_role("radio", name="小安").click()
    done.click()
    expect(edit).to_be_visible()

    # 已收到小美的款項，還可以選剩下的，選完就不能再加
    paid.add("m-c")
    page.reload(wait_until="networkidle")
    edit.click()
    for _ in range(3):
        page.get_by_role("button", name="增加啤酒 個數").click()
    expect(count.get_by_role("status")).to_have_text("5")
    expect(page.get_by_role("button", name="增加啤酒 個數")).to_be_disabled()
    # 認領的總數已經超過數量，誰改都會動到她付過的金額
    claims["i-beer"]["m-c"] = 6
    page.reload(wait_until="networkidle")
    expect(beer).to_be_disabled()
    expect(page.get_by_text("2 個", exact=True)).to_be_visible()
    expect(page.get_by_text("共認領 8 個")).to_be_visible()
    expect(page.get_by_role("checkbox", name="可樂")).to_be_enabled()
    expect(page.get_by_role("button", name="全選")).to_have_count(0)

    # 只有 1 個的品項兩個人都選，要看得出為什麼金額變少
    claims["i-cola"] = {"m-b": 1, "m-c": 1}
    page.reload(wait_until="networkidle")
    expect(page.get_by_text("1 個，共認領 2 個")).to_be_visible()

    # 停在「我的品項」時房主勾了已收到，畫面變成帳單，按一次上一頁就回到選身分
    page.goto("about:blank")
    page.goto(f"{BASE_URL}/r/TSTCMA", wait_until="networkidle")
    # 停在帳單頁的人也看得到
    expect(page.get_by_text("共認領 2 個")).to_be_visible()
    edit.click()
    expect(title).to_be_visible()
    paid.add("m-b")
    expect(page.get_by_label("帳單明細")).to_be_visible(timeout=10_000)
    page.wait_for_timeout(300)
    page.get_by_role("button", name="上一頁").click()
    expect(picker).to_be_visible()
    page.goto(f"{BASE_URL}/r/TSTCMA", wait_until="networkidle")
    expect(page.get_by_label("帳單明細")).to_be_visible()
    expect(edit).to_have_count(0)
    context.close()
    print("PASS: claim flow")


SLOW_MANAGE_API = """
const paid = {};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const reply = (body) => new Response(JSON.stringify(body), {
  headers: { "content-type": "application/json" },
});
const realFetch = window.fetch;
window.fetch = async (input, init = {}) => {
  const url = String(input.url || input);
  if (!url.includes("/api/rooms/")) return realFetch(input, init);
  if (init.method === "PATCH") {
    const id = url.split("/members/")[1];
    await wait(300);
    paid[id] = JSON.parse(init.body).paid ? "2026-12-29T00:00:00Z" : null;
    const paidAt = paid[id];
    await wait(300);
    return reply({ id, name: id, paidAt });
  }
  // 伺服器先查好，過一陣子才回來
  const room = JSON.parse(JSON.stringify(ROOM));
  for (const member of room.bill.members) member.paidAt = paid[member.id] ?? null;
  await wait(2500);
  return reply(room);
};
"""


def run_fast_paid_flow(browser) -> None:
    """房主快速接著勾好幾個「已收到」，定期重新查詢不能把剛勾的蓋回去。"""
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    page.add_init_script(SLOW_MANAGE_API.replace("ROOM", json.dumps(MOCK_100_BILL), 1))
    page.goto(f"{BASE_URL}/manage/TSTXYZ?k=mock-owner-key-1234567890")
    boxes = [page.get_by_role("checkbox", name=f"{name} 已收到") for name in ("乙", "丙")]
    expect(boxes[0]).to_be_visible(timeout=10000)

    def expect_steady(want: bool) -> None:
        for _ in range(45):
            seen = [box.get_attribute("aria-checked") == "true" for box in boxes]
            assert seen == [want, want], f"勾選跳回去了：{seen}"
            page.wait_for_timeout(100)

    for want in (True, False):
        # 等到有一次查詢正在路上才點
        page.wait_for_timeout(3000)
        for box in boxes:
            box.click()
        expect_steady(want)

    # 同一個連點三下，停在最後點的樣子
    for _ in range(3):
        boxes[0].click()
    expect(boxes[0]).to_be_checked()
    page.wait_for_timeout(5000)
    expect(boxes[0]).to_be_checked()

    # 前一次失敗，後面又點過時，接著送最後那次（未收款→勾選失敗→取消成功、已收款→取消失敗→勾回成功）
    page.evaluate("""() => {
      window.__paidLog = [];
      let finishFirst = null;
      let mode = null;
      window.__setPaidTestMode = (next) => { window.__paidLog = []; mode = next; finishFirst = null; };
      window.__releaseFirstPaid = () => { if (finishFirst) finishFirst(); };
      const json = (body, status = 200) => new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
      window.fetch = async (input, init = {}) => {
        const url = String(input.url || input);
        if (!url.includes("/api/rooms/")) return realFetch(input, init);
        if (init.method !== "PATCH") {
          return new Promise(() => {});
        }
        const id = url.split("/members/")[1];
        const body = JSON.parse(init.body);
        window.__paidLog.push(body.paid);
        if (window.__paidLog.length === 1) {
          await new Promise((resolve) => { finishFirst = resolve; });
          if (mode === "check_fail_then_uncheck") return json({ error: "amount_changed" }, 409);
          return json({ error: "internal_error" }, 500);
        }
        return json({ id, name: id, paidAt: body.paid ? "2026-12-29T00:00:00Z" : null });
      };
    }""")
    page.evaluate("() => window.__setPaidTestMode('check_fail_then_uncheck')")
    boxes[1].click()
    page.wait_for_function("() => window.__paidLog.length === 1")
    boxes[1].click()
    page.evaluate("() => window.__releaseFirstPaid()")
    page.wait_for_function("() => window.__paidLog.length === 2", timeout=4000)
    expect(boxes[1]).not_to_be_checked()
    expect(page.get_by_text("金額已變更，請再確認")).to_have_count(0)

    page.evaluate("() => window.__setPaidTestMode('uncheck_fail_then_check')")
    boxes[0].click()
    page.wait_for_function("() => window.__paidLog.length === 1")
    boxes[0].click()
    page.evaluate("() => window.__releaseFirstPaid()")
    page.wait_for_function("() => window.__paidLog.length === 2", timeout=4000)
    expect(boxes[0]).to_be_checked()
    expect(page.get_by_text("暫時連不上，晚點再試")).to_have_count(0)

    # 沒有網路時沒存成功，也查不到最新的，回到上次存成功的樣子
    page.evaluate("() => { window.fetch = () => Promise.reject(new TypeError('offline')); }")
    for box in boxes:
        box.click()
    expect(boxes[0]).to_be_checked()
    expect(boxes[1]).not_to_be_checked()
    context.close()
    print("PASS: fast paid flow")


def make_edit_room() -> dict:
    """乙已收到款項、啤酒讓大家認領、第二題有人投過的房間。"""
    ids = {name: f"30000000-0000-4000-8000-00000000000{index}" for index, name in enumerate("甲乙丙", 1)}
    return {
        "version": "v1",
        "room": {"code": "TSTEDT", "name": "火鍋聚餐", "type": "bill", "status": "open"},
        "expectedTotal": 3,
        "questions": [
            {"id": "10000000-0000-4000-8000-000000000001", "text": "續攤嗎", "requiredVotes": 2, "locked": False},
            {"id": "10000000-0000-4000-8000-000000000002", "text": "該散了嗎", "requiredVotes": 2, "locked": True},
        ],
        "bill": {
            "members": [
                {"id": ids[name], "name": name, "isPayer": name == "甲", "roundUp": False, "canRoundUp": False,
                 "paidAt": "2026-12-29T10:00:00.000Z" if name == "乙" else None, "amount": amount}
                for name, amount in (("甲", 180), ("乙", 140), ("丙", 100))
            ],
            "items": [
                {"id": "40000000-0000-4000-8000-000000000001", "name": "鍋底", "price": 300, "splitMode": "equal",
                 "claimable": False, "quantity": 1, "weights": {i: 1 for i in ids.values()},
                 "shares": {i: 100 for i in ids.values()}},
                {"id": "40000000-0000-4000-8000-000000000002", "name": "啤酒", "price": 120, "splitMode": "ratio",
                 "claimable": True, "quantity": 6, "weights": {ids["甲"]: 0, ids["乙"]: 2, ids["丙"]: 0},
                 "shares": {ids["甲"]: 80, ids["乙"]: 40, ids["丙"]: 0}},
            ],
            "payerMemberId": ids["甲"],
            "serviceFeePct": 0,
            "payment": None,
            "subtotal": 420,
            "serviceFee": 0,
            "total": 420,
        },
    }


def run_edit_room_flow(browser) -> None:
    """房間建好之後，房主回去改品項和名單，改到已收款的人要先確認。"""
    context = browser.new_context(viewport={"width": 360, "height": 780})
    page = context.new_page()
    room = make_edit_room()
    saved = []

    def handle(route):
        request = route.request
        if "/api/templates" in request.url:
            route.fulfill(json={"templates": []})
        elif request.url.endswith("/manage/edit") and request.method == "PUT":
            body = json.loads(request.post_data or "{}")
            paid = [m for m in room["bill"]["members"] if m["paidAt"]]
            if any(m["id"] not in body["unpaidMemberIds"] for m in paid):
                members = [{"id": m["id"], "name": m["name"]} for m in paid]
                route.fulfill(status=409, json={"error": "paid_changed", "members": members})
                return
            saved.append(body)
            room["room"]["name"] = body["name"]
            route.fulfill(json={"status": "ok"})
        elif request.url.endswith("/manage/edit"):
            route.fulfill(json=room)
        elif "/api/rooms/TSTEDT" in request.url:
            questions = [
                {"id": q["id"], "text": q["text"], "status": "voting", "turnout": 0, "myAnswer": None}
                for q in room["questions"]
            ]
            route.fulfill(json={"room": room["room"], "bill": room["bill"], "questions": questions})
        else:
            route.continue_()

    page.route("**/api/**", handle)

    def open_edit() -> None:
        page.get_by_role("button", name="更多").click()
        page.get_by_role("menuitem", name="編輯").click()
        expect(page.get_by_label("房間名稱")).to_have_value(room["room"]["name"], timeout=10000)

    manage_url = f"{BASE_URL}/manage/TSTEDT?k=mock-owner-key-1234567890"
    page.goto(manage_url)
    expect(page.get_by_role("heading", name="火鍋聚餐")).to_be_visible(timeout=10000)

    # 改到一半退出，不會存，再進來是房間現在的內容
    open_edit()
    page.get_by_label("房間名稱").fill("不要存")
    page.get_by_role("button", name="上一頁").click()
    expect(page.get_by_role("heading", name="火鍋聚餐")).to_be_visible()
    open_edit()

    page.get_by_label("房間名稱").fill("週六火鍋")
    page.get_by_role("button", name="編輯 鍋底").click()
    # 價格清空就按下一步，要留在這一頁，不能存成刪到一半的數字
    page.get_by_label("鍋底 的價格").press("End")
    for _ in "300":
        page.get_by_label("鍋底 的價格").press("Backspace")
    page.get_by_role("button", name="下一步").click()
    expect(page.get_by_role("alert").filter(has_text="整數")).to_be_visible()
    expect(page.get_by_role("heading", name="品項")).to_be_visible()
    # 按 Escape 放棄，回到原本的價格。沒改完就按「選取」，回來時不會又打開
    expect(page.get_by_label("鍋底 的名稱")).to_be_focused()
    page.get_by_label("鍋底 的價格").press("Escape")
    expect(page.get_by_role("button", name="編輯 鍋底")).to_contain_text("300")
    page.get_by_role("button", name="編輯 鍋底").click()
    page.get_by_label("鍋底 的價格").fill("x")
    page.get_by_role("button", name="選取").click()
    page.get_by_role("button", name="取消", exact=True).click()
    page.get_by_role("button", name="編輯 鍋底").click()
    page.get_by_label("鍋底 的價格").fill("330")
    page.get_by_label("鍋底 的價格").press("Enter")
    expect(page.get_by_role("button", name="編輯 鍋底")).to_contain_text("330")

    # 改品項到一半點別人的列（輸入框沒離開），另一列要打得開且前一個要套用
    page.get_by_role("button", name="編輯 鍋底").click()
    page.get_by_label("鍋底 的價格").fill("350")
    page.evaluate("() => document.querySelector('button[aria-label=\"編輯 啤酒\"]').click()")
    expect(page.get_by_label("啤酒 的名稱")).to_have_count(1)
    expect(page.get_by_role("button", name="編輯 鍋底")).to_contain_text("350")
    page.get_by_label("啤酒 的名稱").press("Escape")
    page.get_by_role("button", name="編輯 鍋底").click()
    page.get_by_label("鍋底 的價格").fill("330")
    page.get_by_label("鍋底 的價格").press("Enter")
    expect(page.get_by_role("button", name="編輯 鍋底")).to_contain_text("330")

    # 重新整理，改過的還在
    page.reload()
    expect(page.get_by_label("房間名稱")).to_have_value("週六火鍋", timeout=10000)
    expect(page.get_by_role("button", name="編輯 鍋底")).to_contain_text("330")

    page.get_by_role("button", name="下一步").click()
    page.get_by_role("button", name="編輯 丙").click()
    page.get_by_label("丙 的名字").fill("小丙")
    # 有些手機按下一步時輸入框不會離開，也要一次就套用並換頁
    page.evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent === '下一步').click()")
    expect(page.get_by_role("heading", name="分帳")).to_be_visible()
    page.get_by_role("button", name="上一頁").click()
    expect(page.get_by_role("button", name="編輯 小丙")).to_be_visible()

    # 改名到一半點別人的鉛筆（輸入框沒離開），另一列要打得開且前一個要套用
    page.get_by_role("button", name="編輯 小丙").click()
    page.get_by_label("小丙 的名字").fill("小小丙")
    page.evaluate("() => document.querySelector('button[aria-label=\"編輯 乙\"]').click()")
    expect(page.get_by_label("乙 的名字")).to_have_count(1)
    expect(page.get_by_role("button", name="編輯 小小丙")).to_be_visible()
    page.get_by_label("乙 的名字").press("Escape")
    page.get_by_role("button", name="編輯 小小丙").click()
    page.get_by_label("小小丙 的名字").fill("小丙")
    page.get_by_label("小小丙 的名字").press("Enter")
    expect(page.get_by_role("button", name="編輯 小丙")).to_be_visible()
    assert_aligned(page)
    page.get_by_label("新增名字").fill("丁")
    page.get_by_role("button", name="新增").click()
    page.get_by_role("button", name="下一步").click()
    # 分帳和建房一樣能一次分好幾個。大家認領好的 2 個還在，房主幫小丙加 1 個
    page.get_by_role("button", name="選取").click()
    page.get_by_role("checkbox", name="鍋底").click()
    page.get_by_role("button", name="分配").click()
    page.get_by_role("dialog").get_by_role("button", name="取消全選").click()
    page.get_by_role("dialog").get_by_role("button", name="全選").click()
    page.get_by_role("dialog").get_by_role("button", name="套用").click()
    page.get_by_role("button", name="取消", exact=True).click()
    page.get_by_role("button", name="啤酒").click()
    expect(page.get_by_role("textbox", name="啤酒 乙 份數")).to_have_value("2")
    page.get_by_role("button", name="增加啤酒 小丙 份數").click()
    page.get_by_role("button", name="下一步").click()

    # 6 個裡剩 3 個沒人認領
    expect(page.get_by_text("含未認領 60")).to_be_visible()
    # 有人投過的題目不能改，也不能關掉匿名投票
    expect(page.get_by_role("textbox", name="題目 2", exact=True)).to_be_disabled()
    expect(page.get_by_role("textbox", name="題目 1", exact=True)).to_be_enabled()
    page.get_by_role("switch", name="匿名投票").click()
    expect(page.get_by_text("已有投票，無法關閉")).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "360px 有橫向捲軸"

    click_to_confirm(page, page.get_by_role("button", name="儲存"))
    dialog = page.get_by_role("dialog")
    expect(dialog).to_contain_text("重新收款乙")
    assert_aligned(page)
    maybe_shot(page, "edit_paid_changed.png")
    dialog.get_by_role("button", name="取消").click()
    expect(dialog).to_be_hidden()
    assert saved == []

    # 確認的時候丙也付款了，要再問一次
    page.get_by_role("button", name="儲存").click()
    expect(dialog).to_contain_text("重新收款乙")
    room["bill"]["members"][2]["paidAt"] = "2026-12-29T10:05:00.000Z"
    pressed = dialog.get_by_role("button", name="儲存").bounding_box()
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog).to_contain_text("重新收款乙、丙")
    assert_apart(page, pressed)
    assert saved == []
    dialog.get_by_role("button", name="儲存").click()
    expect(page.get_by_role("heading", name="週六火鍋")).to_be_visible()
    expect(page).to_have_url(manage_url)

    body = saved[0]
    members = room["bill"]["members"]
    assert [m.get("id") for m in body["members"]] == [m["id"] for m in members] + [None], body["members"]
    assert [m["name"] for m in body["members"]] == ["甲", "乙", "小丙", "丁"]
    assert body["items"][0]["price"] == 330 and body["items"][0]["id"] == room["bill"]["items"][0]["id"]
    assert body["items"][0]["weights"] == [1, 1, 1, 1], body["items"]
    assert body["items"][1]["claimable"] and body["items"][1]["quantity"] == 6
    # 只有小丙的個數是房主改的，其他人存的時候用最新的認領
    assert body["items"][1]["weights"] == [0, 2, 1, 0], body["items"]
    assert body["items"][1]["keepClaims"] == [0, 1, 3], body["items"]
    assert [q["id"] for q in body["questions"]] == [q["id"] for q in room["questions"]]
    context.close()
    print("PASS: edit room flow")


def run_edit_conflict_flow(browser) -> None:
    """別台裝置存過時換成最新的內容；刪到剩兩個人又有匿名投票時，說明原因並帶回名單。"""
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    room = make_edit_room()
    saved = []

    def handle(route):
        request = route.request
        if "/api/templates" in request.url:
            route.fulfill(json={"templates": []})
        elif request.method == "PUT":
            body = json.loads(request.post_data or "{}")
            if body["version"] != room["version"]:
                route.fulfill(status=409, json={"error": "conflict"})
                return
            saved.append(body)
            route.fulfill(json={"status": "ok"})
        else:
            route.fulfill(json=room)

    page.route("**/api/**", handle)
    page.goto(f"{BASE_URL}/manage/TSTEDT/edit?k=mock-owner-key-1234567890&step=bill-items")
    expect(page.get_by_role("button", name="編輯 鍋底")).to_be_visible(timeout=10000)
    next_step = page.get_by_role("button", name="下一步")

    for heading in ("名單", "分帳", "確認明細"):
        next_step.click()
        expect(page.get_by_role("heading", name=heading)).to_be_visible()
    room["bill"]["items"][0]["name"] = "甜點"
    room["version"] = "v2"
    page.get_by_role("button", name="儲存").click()
    replaced = page.get_by_text("房間已在其他裝置變更，已載入最新內容")
    expect(replaced).to_be_visible()
    assert saved == []

    # 改到一半重新整理時別台裝置存過，也換成最新的
    room["bill"]["items"][0]["name"] = "冰淇淋"
    room["version"] = "v3"
    page.reload()
    expect(replaced).to_be_visible(timeout=10000)

    # 換完頁才按下一次，不然電腦忙的時候兩下只算一次
    for heading in ("分帳", "名單"):
        page.get_by_role("button", name="上一頁").click()
        expect(page.get_by_role("heading", name=heading)).to_be_visible()
    page.get_by_role("button", name="移除 丙").click()
    next_step.click()
    expect(page.get_by_role("button", name="冰淇淋")).to_be_visible()
    next_step.click()
    page.get_by_role("button", name="儲存").click()
    page.get_by_role("button", name="回名單").click()
    expect(page.get_by_role("heading", name="名單")).to_be_visible()
    assert saved == []
    context.close()
    print("PASS: edit conflict flow")


def run_vote_offline_flow(browser) -> None:
    """投票時沒有網路或訊號很弱，題目要退回還沒投，連上之後能再投。"""
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    question = {"id": "q-1", "text": "該散了嗎", "status": "voting", "myAnswer": None}
    room = {"code": "TSTCAT", "name": "週五聚餐", "type": "signal", "status": "open"}
    sent = []
    offline = {"on": False, "stuck": False}
    held = []

    def handle(route) -> None:
        request = route.request
        if offline["on"]:
            route.abort()
        elif request.method != "GET":
            if offline["stuck"]:
                held.append(route)
                return
            sent.append(request.post_data_json["answer"])
            question["myAnswer"] = sent[-1]
            route.fulfill(json={"status": "ok", "myAnswer": sent[-1]})
        else:
            route.fulfill(json={"room": room, "questions": [question]})

    page.route("**/api/**", handle)
    page.goto(f"{BASE_URL}/r/TSTCAT")
    yes = page.get_by_role("button", name="要", exact=True)
    expect(yes).to_be_visible(timeout=10000)
    offline["on"] = True
    yes.click()
    expect(page.get_by_text("連不上網路")).to_be_visible()
    expect(yes).to_be_enabled()
    offline["on"] = False
    # 送出後一直沒有回應，不能停在已投票
    offline["stuck"] = True
    yes.click()
    expect(yes).to_have_count(0)
    expect(yes).to_be_enabled(timeout=15000)
    offline["stuck"] = False
    held.pop().abort()
    yes.click()
    expect(yes).to_have_count(0)
    assert sent == ["yes"], sent
    context.close()
    print("PASS: vote offline flow")


def open_payment_step(page) -> None:
    # 等畫面準備好、每一步換完頁才往下填，電腦忙的時候才不會漏掉
    page.goto(f"{BASE_URL}/new?step=bill-items", wait_until="networkidle")
    page.locator("#room-name").fill("火鍋聚餐")
    page.get_by_label("品項名稱").fill("鍋底")
    page.get_by_label("品項價格").fill("100")
    page.get_by_role("button", name="下一步").click()
    expect(page.get_by_role("heading", name="名單")).to_be_visible()
    for name in ("甲", "乙"):
        page.get_by_label("新增名字").fill(name)
        page.get_by_role("button", name="新增").click()
    for heading in ("分帳", "確認明細"):
        page.get_by_role("button", name="下一步").click()
        expect(page.get_by_role("heading", name=heading)).to_be_visible()
    page.get_by_role("switch", name="付款資訊").click()
    # 展開動畫的第一格高度是 0，這時改寫銀行代碼會變成空白。先點得到欄位才往下填
    page.get_by_label("銀行代碼", exact=True).click()


def touch_drag(page, x: float, y: float, dy: float, steps: int = 8) -> int:
    """用 CDP 送真實觸控拖曳，回傳過程中觸發了幾次 pointercancel。"""
    page.evaluate(
        "() => { window.__pc = 0; document.addEventListener('pointercancel', () => { window.__pc += 1; }, { capture: true }); }"
    )
    cdp = page.context.new_cdp_session(page)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
    for i in range(1, steps + 1):
        cdp.send(
            "Input.dispatchTouchEvent",
            {"type": "touchMove", "touchPoints": [{"x": x, "y": y + dy * i / steps}]},
        )
        page.wait_for_timeout(16)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(100)
    return page.evaluate("() => window.__pc")


def assert_account_double_tap_safe(page, bank, account, history, saved_list, label: str, touch: bool = False) -> None:
    """展開清單會讓帳號欄移位，連按兩下不能誤選或刪掉用過的帳號。"""
    # 等視窗滑入動畫結束，量到的座標才準（電腦忙時固定等 350ms 可能不夠）
    page.wait_for_timeout(350)
    page.evaluate("""() => Promise.all(
      document.getAnimations({ subtree: true })
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {}))
    )""")
    page.evaluate("""() => {
      if (window.__tapTimes) return;
      window.__tapTimes = [];
      document.addEventListener('click', (event) => {
        if (event.detail > 0) window.__tapTimes.push(performance.now());
      }, true);
    }""")
    for pos in ("center", "right"):
        if touch:
            attempts = [(f"touch-{gap}ms", gap, True) for gap in (120, 250)]
        else:
            attempts = [("mouse-dbl", 0, False), ("mouse-120ms", 120, False)]
        for kind, gap, use_touch in attempts:
            for retry in range(3):
                # 先換成別的帳號再填回目標值，onChange 才會把清單收起，第一下才會真的「點帳號欄才展開」
                bank.fill("555")
                account.fill("0000")
                account.fill("55556666")
                expect(history).to_have_count(0)
                box = account.bounding_box()
                cy = box["y"] + box["height"] / 2
                tx = box["x"] + box["width"] / 2 if pos == "center" else box["x"] + box["width"] - 20
                page.evaluate("() => { window.__tapTimes = []; }")
                if use_touch:
                    page.touchscreen.tap(tx, cy)
                    page.wait_for_timeout(gap)
                    page.touchscreen.tap(tx, cy)
                elif gap == 0:
                    page.mouse.dblclick(tx, cy)
                else:
                    page.mouse.click(tx, cy)
                    page.wait_for_timeout(gap)
                    page.mouse.click(tx, cy)
                page.wait_for_timeout(100)
                taps = page.evaluate("() => window.__tapTimes")
                # 電腦忙時兩下實際間隔超過 400ms 會超出防護視窗，復原狀態後重試避免誤報
                if len(taps) >= 2 and taps[1] - taps[0] >= 400 and retry < 2:
                    page.evaluate(
                        "(list) => localStorage.setItem('signal:payments', JSON.stringify(list))",
                        saved_list,
                    )
                    if history.count() > 0:
                        page.keyboard.press("Escape")
                        expect(history).to_have_count(0)
                    continue
                assert len(taps) >= 2 and taps[1] - taps[0] < 400, f"{label} {kind} {pos} 兩下間隔超過 400ms：{taps}"
                expect(bank, f"{label} {kind} {pos} 誤改銀行代碼").to_have_value("555")
                expect(account, f"{label} {kind} {pos} 誤改帳號").to_have_value("55556666")
                assert page.evaluate("JSON.parse(localStorage.getItem('signal:payments') || '[]')") == saved_list, (
                    f"{label} {kind} {pos} 誤刪用過的帳號"
                )
                expect(history, f"{label} {kind} {pos} 沒有展開清單").to_be_visible()
                page.keyboard.press("Escape")
                expect(history).to_have_count(0)
                break


def run_payment_history_flow(browser) -> None:
    """用過的收款帳號會記住，可以選，也可以逐筆刪除。"""
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    captured = []
    install_mock_routes(page, captured)
    bank = page.get_by_label("銀行代碼", exact=True)
    account = page.get_by_label("帳號", exact=True)
    history = page.get_by_role("list", name="用過的帳號")

    # 第一次沒有紀錄，不出現清單
    for number in ("11112222", "33334444"):
        open_payment_step(page)
        bank.fill("822")
        account.fill(number)
        expect(history).to_have_count(0)
        page.get_by_role("button", name="儲存").click()
        page.wait_for_url("**step=share**")

    # 自動帶入上次用的，從清單換成另一筆
    open_payment_step(page)
    expect(account).to_have_value("33334444")
    switch = page.get_by_role("switch", name="付款資訊")
    switch.click()
    page.keyboard.press("Tab")
    expect(history).to_have_count(0)
    switch.click()
    account.click()
    expect(history.get_by_role("listitem")).to_have_count(2)
    maybe_shot(page, "payment-history.png")
    page.wait_for_timeout(450)
    history.get_by_role("button", name="822 11112222", exact=True).click()
    expect(account).to_have_value("11112222")
    expect(history).to_have_count(0)

    # 選完再點一次還會出現，清單不能蓋住上方的「匿名投票」，Esc 關閉後游標留在帳號欄
    account.click()
    expect(history).to_be_visible()
    switch_box = switch.bounding_box()
    history_box = history.bounding_box()
    assert history_box["y"] >= switch_box["y"] + switch_box["height"], f"清單蓋住匿名投票：{history_box} {switch_box}"
    assert history_box["y"] + history_box["height"] <= page.viewport_size["height"], f"清單超出畫面：{history_box}"
    page.keyboard.press("Tab")
    page.keyboard.press("Escape")
    expect(history).to_have_count(0)
    expect(account).to_be_focused()

    # 刪除其他筆，欄位不變；刪除欄位裡這筆，欄位清空
    account.click()
    page.wait_for_timeout(450)
    history.get_by_role("button", name="移除 822 33334444").click()
    expect(account).to_have_value("11112222")
    expect(account).to_be_focused()
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    page.keyboard.press("Enter")
    expect(account).to_be_focused()
    expect(account).to_have_value("")
    expect(bank).to_have_value("")
    expect(history).to_have_count(0)
    page.get_by_role("button", name="儲存").click()
    page.wait_for_url("**step=share**")
    assert page.evaluate("localStorage.getItem('signal:payments')") == "[]", "刪掉的帳號又記回來"
    assert captured[1]["payment"] == {"bankCode": "822", "account": "33334444"}, captured[1]

    # 小螢幕 390x600：連按兩下不能誤選或刪掉用過的帳號，捲動時清單不要收起來
    three_saved = [
        {"bankCode": "822", "account": "9988776655"},
        {"bankCode": "013", "account": "11112222"},
        {"bankCode": "700", "account": "33334444"},
    ]
    for is_touch in (False, True):
        small_ctx = browser.new_context(viewport={"width": 390, "height": 600}, has_touch=is_touch)
        small = small_ctx.new_page()
        install_mock_routes(small, [])
        open_payment_step(small)
        small.evaluate(
            "(list) => localStorage.setItem('signal:payments', JSON.stringify(list))",
            three_saved,
        )
        s_bank = small.get_by_label("銀行代碼", exact=True)
        s_account = small.get_by_label("帳號", exact=True)
        s_history = small.get_by_role("list", name="用過的帳號")
        assert_account_double_tap_safe(
            small,
            s_bank,
            s_account,
            s_history,
            three_saved,
            f"分帳3筆({'touch' if is_touch else 'mouse'})",
            touch=is_touch,
        )
        if is_touch:
            # 剛展開後立刻用鍵盤 Enter 選取不能被擋
            s_account.tap()
            expect(s_history).to_be_visible()
            small.keyboard.press("Tab")
            small.keyboard.press("Enter")
            expect(s_account).to_have_value("9988776655")
            expect(s_history).to_have_count(0)
            # 手指從清單內與清單外拖曳捲動，清單不能收起來
            s_account.tap()
            expect(s_history).to_be_visible()
            small.wait_for_timeout(150)
            h_box = s_history.bounding_box()
            pc_in = touch_drag(small, h_box["x"] + h_box["width"] / 2, h_box["y"] + h_box["height"] / 2, 60)
            assert pc_in > 0, "清單內拖曳沒有觸發 pointercancel"
            expect(s_history).to_be_visible()
            pc_out = touch_drag(small, 20, 180, 60)
            assert pc_out > 0, "清單外拖曳沒有觸發 pointercancel"
            expect(s_history).to_be_visible()
            # 捲動後點外面仍要能收起
            small.touchscreen.tap(20, 180)
            expect(s_history).to_have_count(0)
        # 移除鈕連按兩下不能刪掉兩筆（刪掉後會移位），過了 400ms 可以繼續刪，鍵盤連刪不能被擋
        remove_attempts = (
            [("touch-120ms", 120, True), ("touch-250ms", 250, True)]
            if is_touch
            else [("mouse-dbl", 0, False), ("mouse-120ms", 120, False), ("mouse-250ms", 250, False)]
        )
        for kind, gap, use_touch in remove_attempts:
            small.evaluate(
                "(list) => localStorage.setItem('signal:payments', JSON.stringify(list))",
                three_saved,
            )
            small.keyboard.press("Escape")
            s_account.fill("0000")
            s_account.fill("55556666")
            expect(s_history).to_have_count(0)
            if use_touch:
                s_account.tap()
            else:
                s_account.click()
            expect(s_history.get_by_role("listitem")).to_have_count(3)
            # 先等過剛展開的 400ms，才能測到「刪掉一筆後重新計時」
            small.wait_for_timeout(450)
            rm_box = s_history.get_by_role("button", name="移除 822 9988776655").bounding_box()
            rx = rm_box["x"] + rm_box["width"] / 2
            ry = rm_box["y"] + rm_box["height"] / 2
            if use_touch:
                small.touchscreen.tap(rx, ry)
                small.wait_for_timeout(gap)
                small.touchscreen.tap(rx, ry)
            elif gap == 0:
                small.mouse.dblclick(rx, ry)
            else:
                small.mouse.click(rx, ry)
                small.wait_for_timeout(gap)
                small.mouse.click(rx, ry)
            expect(s_history.get_by_role("listitem"), f"移除鈕 {kind} 連按刪掉兩筆").to_have_count(2)
            # 等過 400ms 後再點同一位置，應可正常刪掉移位上來的下一筆
            small.wait_for_timeout(450)
            if use_touch:
                small.touchscreen.tap(rx, ry)
            else:
                small.mouse.click(rx, ry)
            expect(s_history.get_by_role("listitem")).to_have_count(1)
        if not is_touch:
            small.evaluate(
                "(list) => localStorage.setItem('signal:payments', JSON.stringify(list))",
                three_saved,
            )
            s_account.fill("0000")
            s_account.fill("55556666")
            expect(s_history).to_have_count(0)
            s_account.click()
            expect(s_history.get_by_role("listitem")).to_have_count(3)
            small.wait_for_timeout(450)
            for _ in range(2):
                small.keyboard.press("Tab")
                small.keyboard.press("Tab")
                small.keyboard.press("Enter")
            expect(s_history.get_by_role("listitem")).to_have_count(1)
        small_ctx.close()

    context.close()
    print("PASS: payment history flow")


def run_pending_item_flow(browser) -> None:
    """品項打好沒按新增就按下一步，不能漏掉。"""
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    install_mock_routes(page, [])
    page.goto(f"{BASE_URL}/new?step=bill-items")
    page.get_by_label("房間名稱").fill("週五聚餐")
    page.get_by_label("品項名稱").fill("火鍋")
    page.get_by_role("button", name="下一步").click()
    expect(page.get_by_role("alert").filter(has_text="的整數")).to_be_visible()  # 沒填價格，留在原本的步驟
    expect(page.get_by_label("品項名稱")).to_have_value("火鍋")

    page.get_by_label("品項價格").fill("599")
    page.get_by_role("button", name="下一步").click()
    name = page.get_by_label("新增名字")
    for member in ("阿明", "小美"):
        name.fill(member)
        name.press("Enter")
    page.get_by_role("button", name="下一步").click()
    expect(page.get_by_text("火鍋")).to_be_visible()

    # 回到品項，沒有新打東西就不會多一項
    page.goto(f"{BASE_URL}/new?step=bill-items")
    expect(page.get_by_role("button", name="移除 火鍋")).to_have_count(1)
    page.get_by_role("button", name="下一步").click()
    expect(name).to_be_visible()
    context.close()
    print("PASS: pending item flow")


def run_entry_retry_flow(browser) -> None:
    """代碼打錯後，直接打就能重打。"""
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    page.route("**/api/rooms/**", lambda route: route.fulfill(
        status=404, json={"error": {"code": "not_found", "message": "找不到"}}))
    page.goto(BASE_URL)
    code = page.get_by_label("房間代碼")
    code.click()
    for wrong in ("ZZZZZZ", "YYYYYY"):
        page.keyboard.type(wrong)
        expect(page.get_by_text("找不到這個房間")).to_be_visible()
        expect(code).to_have_value(wrong)
        expect(code).to_be_focused()

    # 最近的房間已經不在了，清空後清單還要在
    page.evaluate("localStorage.setItem('signal:recent-rooms', JSON.stringify(['ZZZZZZ']))")
    page.reload()
    code.click()
    recent = page.get_by_role("button", name="ZZZZZZ")
    recent.click()
    expect(page.get_by_text("找不到這個房間")).to_be_visible()
    code.fill("")
    expect(recent).to_be_visible()
    context.close()
    print("PASS: entry retry flow")


FAKE_CAMERA = """
(path) => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 480 });
  const ctx = canvas.getContext('2d');
  window.cameraStopped = false;
  const draw = () => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 640, 480);
    ctx.save();
    ctx.translate(130, 50);
    ctx.scale(380 / path.size, 380 / path.size);
    ctx.fillStyle = '#000';
    ctx.fill(new Path2D(path.d));
    ctx.restore();
  };
  setInterval(draw, 50);
  navigator.mediaDevices.getUserMedia = async () => {
    draw();
    const stream = canvas.captureStream(20);
    const track = stream.getTracks()[0];
    const stop = track.stop.bind(track);
    track.stop = () => { window.cameraStopped = true; stop(); };
    return stream;
  };
}
"""


def run_scan_and_owner_flow(browser) -> None:
    """掃房間 QR code 進房間，自己開過的房間可以從首頁回到房主頁面。"""
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    install_mock_routes(page, [])

    # 用分享畫面真的 QR code 當相機畫面
    page.goto(f"{BASE_URL}/new?step=share&code=TSTXYZ")
    # 剛打開時連結還沒有網址，那時的 QR code 掃不進房間
    expect(page.get_by_label("複製房間連結")).to_contain_text(BASE_URL.split("//")[1])
    svg = page.get_by_label("房間 QR code")
    qr = svg.evaluate("""el => {
      const root = el.matches('svg') ? el : el.querySelector('svg');
      return { d: root.querySelector('path').getAttribute('d'), size: root.viewBox.baseVal.width };
    }""")
    page.goto(BASE_URL)
    maybe_shot(page, "entry-scan-button.png")
    page.evaluate(FAKE_CAMERA, qr)
    page.get_by_role("button", name="掃描 QR code").click()
    page.wait_for_url("**/r/TSTXYZ")
    assert page.evaluate("window.cameraStopped"), "掃完相機沒有關掉"

    # 不允許相機
    page.goto(BASE_URL)
    page.evaluate("""() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('denied', 'NotAllowedError');
      };
    }""")
    page.get_by_role("button", name="掃描 QR code").click()
    expect(page.get_by_text("沒有相機權限，請到設定開啟")).to_be_visible()
    maybe_shot(page, "entry-scan-denied.png")
    # next dev 左下角的標示會蓋住按鈕，用鍵盤按
    page.get_by_role("button", name="取消").press("Enter")

    # 只逛過的房間沒有房主頁面，用房主連結進去過才有
    code = page.get_by_label("房間代碼")
    code.click()
    expect(page.get_by_role("button", name="TSTXYZ", exact=True)).to_be_visible()
    expect(page.get_by_role("button", name="TSTXYZ 房主頁面")).to_have_count(0)
    code.evaluate("""(el, text) => {
      const data = new DataTransfer();
      data.setData('text', text);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }""", "https://split.cyic.top/manage/TSTXYZ?k=owner")
    page.wait_for_url("**/manage/TSTXYZ?k=owner")
    expect(page.get_by_role("heading", name="火鍋聚餐")).to_be_visible()
    page.goto(BASE_URL)
    page.get_by_label("房間代碼").click()
    maybe_shot(page, "entry-recent-owner.png")
    page.get_by_role("button", name="TSTXYZ 房主頁面").click()
    page.wait_for_url("**/manage/TSTXYZ?k=owner")
    expect(page.get_by_role("heading", name="火鍋聚餐")).to_be_visible()

    # 首頁清除後，房主頁面重新查詢時不能把房間加回去
    page.evaluate("localStorage.removeItem('signal:recent-rooms')")
    with page.expect_response("**/api/rooms/TSTXYZ/manage*", timeout=15000):
        pass
    page.wait_for_timeout(200)
    assert page.evaluate("localStorage.getItem('signal:recent-rooms')") is None, "清除後又出現"
    page.go_back()
    expect(page.get_by_label("房間代碼")).to_be_visible()
    expect(page.get_by_role("button", name="TSTXYZ 房主頁面")).to_have_count(0)
    context.close()
    print("PASS: scan and owner flow")


def run_modal_scrim_flow(browser) -> None:
    """視窗後面的遮罩要蓋滿畫面。"""
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()
    room = {"code": "TSTCAT", "name": "週五聚餐", "type": "signal", "status": "open"}
    question = {"id": "q-1", "text": "該散了嗎", "status": "voting", "turnout": 3}
    page.route("**/api/**", lambda route: route.fulfill(json={"room": room, "questions": [question]}))
    page.goto(f"{BASE_URL}/manage/TSTCAT?k=owner")
    page.get_by_role("button", name="揭曉").click()
    expect(page.get_by_role("dialog")).to_be_visible()
    page.wait_for_timeout(500)
    assert page.locator(".modal-scrim").bounding_box() == {"x": 0, "y": 0, "width": 1280, "height": 800}
    page.mouse.click(20, 20)
    expect(page.get_by_role("dialog")).to_have_count(0)

    # 「揭曉」在畫面的每個高度，確認視窗都要避開它
    for height in (568, 640, 844):
        page.set_viewport_size({"width": 360, "height": height})
        reveal = page.get_by_role("button", name="揭曉")
        for top in (0, height // 2 - 120, height - 330):
            page.evaluate("(top) => { document.querySelector('h1').style.paddingTop = `${top}px`; }", top)
            page.wait_for_timeout(100)
            click_to_confirm(page, reveal)
            page.keyboard.press("Escape")
            expect(page.get_by_role("dialog")).to_have_count(0)

    page.get_by_role("button", name="更多").click()
    click_to_confirm(page, page.get_by_role("menuitem", name="關閉房間"))
    expect(page.get_by_role("dialog", name="關閉房間確認")).to_contain_text("關閉後不能再編輯、投票、揭曉")
    context.close()
    print("PASS: modal scrim flow")


RECEIPT_JSON = json.dumps(
    {"items": [{"name": "牛五花", "price": 320}, {"name": "可樂", "price": 60}], "total": 380},
    ensure_ascii=False,
)


def open_receipt_page(browser, **context_options):
    context = browser.new_context(viewport={"width": 360, "height": 640}, **context_options)
    context.route("**/api/templates**", lambda route: route.fulfill(json={"templates": []}))
    page = context.new_page()
    page.goto(f"{BASE_URL}/new?step=bill-items", wait_until="networkidle")
    page.get_by_role("button", name="AI 讀收據", exact=True).click()
    return context, page


def run_receipt_cat_flow(browser) -> None:
    """讀收據的貓：只能延後顯示，不能擋住操作或把過期的結果顯示出來。"""
    context, page = open_receipt_page(browser)
    text = page.get_by_label("收據內容")
    preview = page.get_by_role("button", name="預覽")
    apply = page.get_by_role("button", name="套用")
    cat = page.locator(".egg-cat")
    expect(page.locator(".egg-cat canvas")).to_be_hidden()

    # 複製 prompt：貓站在那顆按鈕上，而且在按下去的位置附近
    context.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE_URL)
    page.get_by_role("button", name="複製 AI 讀收據 prompt").click(position={"x": 300, "y": 24})
    page.wait_for_function(
        """() => {
            const canvas = document.querySelector('.egg-cat canvas');
            const cat = canvas.getBoundingClientRect();
            const button = document.querySelector('[data-cat="prompt"]').getBoundingClientRect();
            return getComputedStyle(canvas).visibility === 'visible'
                && Math.abs(cat.top + 130 - button.top) < 1
                && Math.abs(cat.left + 130 - (button.left + 300)) < 30;
        }""",
        timeout=3000,
    )
    expect(page.locator(".egg-cat canvas")).to_be_hidden(timeout=4000)

    # 讀到一半改內容，舊的結果不能跑出來
    text.fill(RECEIPT_JSON)
    preview.click()
    expect(cat).to_have_attribute("data-phase", "boot")
    text.press("End")
    text.press_sequentially(" ")
    expect(cat).to_have_attribute("data-phase", "idle")
    page.wait_for_timeout(1600)
    expect(apply).to_have_count(0)

    # 讀的時候點一下，馬上看到結果
    preview.click()
    expect(cat).to_have_attribute("data-phase", "boot")
    text.click()
    expect(apply).to_be_visible(timeout=700)
    assert page.locator('[data-cat="preview"]').evaluate("el => el.style.clipPath") == ""

    # 讀不懂：顯示錯誤，貓會自己恢復
    text.fill('{"items":[')
    preview.click()
    expect(page.get_by_text("JSON 格式錯誤")).to_be_visible()
    expect(apply).to_have_count(0)
    expect(cat).to_have_attribute("data-phase", "idle", timeout=4000)

    # 正常讀完並套用
    text.fill(RECEIPT_JSON)
    preview.click()
    expect(cat).to_have_attribute("data-phase", "print", timeout=4000)
    page.mouse.click(10, 10)
    apply.click(timeout=1500)
    expect(page.get_by_role("button", name="移除 牛五花")).to_be_visible()

    # 貓是彩蛋，事情做完就離開畫面
    expect(page.locator(".egg-cat canvas")).to_be_hidden(timeout=5000)
    overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    assert overflow <= 0, f"讀收據頁有橫向捲軸：{overflow}"
    context.close()

    # 關閉動態效果時不等動畫
    context, page = open_receipt_page(browser, reduced_motion="reduce")
    page.get_by_label("收據內容").fill(RECEIPT_JSON)
    page.get_by_role("button", name="預覽").click()
    expect(page.get_by_role("button", name="套用")).to_be_visible(timeout=700)
    context.close()
    print("PASS: receipt cat flow")


CAT_VISIBLE = """[...document.querySelectorAll('.egg-cat canvas')]
    .some((el) => getComputedStyle(el).visibility === 'visible')"""


def open_cat_page(browser, path: str, turnout: list[int] | None = None, frozen: bool = False):
    """假資料的房間，題目還在投票。

    turnout 放在 list 裡，測試中途可以改。frozen 讓時間從開頁就停住，只有測試能往前撥。
    """
    context = browser.new_context(viewport={"width": 375, "height": 812})
    page = context.new_page()
    question = {"id": "q-1", "text": "該散了嗎", "status": "voting", "myAnswer": None}
    room = {"code": "TSTCAT", "name": "週五聚餐", "type": "signal", "status": "open"}

    def handle(route) -> None:
        request = route.request
        if "ZZZZZZ" in request.url:
            route.fulfill(status=404, json={"error": {"code": "not_found", "message": "找不到"}})
        elif request.method != "GET":
            route.fulfill(json={"status": "ok", "myAnswer": request.post_data_json["answer"]})
        elif turnout is not None:
            route.fulfill(json={"room": room, "questions": [{**question, "turnout": turnout[0]}]})
        else:
            route.fulfill(json={"room": room, "questions": [question]})

    page.route("**/api/**", handle)
    page.clock.install(time=0)
    if frozen:
        page.clock.pause_at(1600)
    page.goto(f"{BASE_URL}{path}")
    return context, page


def wait_for_cat(page, limit_ms: int) -> bool:
    for _ in range(limit_ms // 160):
        page.clock.run_for(160)
        if page.evaluate(CAT_VISIBLE):
            return True
        page.wait_for_timeout(5)
    return False


def run_egg_cat_flow(browser) -> None:
    """其他頁面的彩蛋貓：該出來才出來，而且不能洩漏投了什麼。"""
    # 代碼打錯，貓探頭搖頭，演完離開
    context, page = open_cat_page(browser, "/")
    page.get_by_label("房間代碼").fill("ZZZZZZ")
    expect(page.get_by_text("找不到這個房間")).to_be_visible()
    assert wait_for_cat(page, 2000), "代碼打錯時貓沒有出來"
    page.clock.run_for(5000)
    assert not page.evaluate(CAT_VISIBLE), "搖完頭沒有離開"
    context.close()

    # 站在底部按鈕列上面時，不能把頁面撐高
    context, page = open_cat_page(browser, "/new?step=bill-members")
    page.get_by_role("button", name="下一步").wait_for()
    page.wait_for_timeout(900)  # 進場動畫會讓頁面暫時高 1px
    height = "document.documentElement.scrollHeight"
    before = page.evaluate(height)
    assert wait_for_cat(page, 40000), "放著不動時貓沒有出來"
    page.clock.run_for(1000)
    assert page.evaluate(height) == before, "貓把頁面撐高了"
    page.clock.run_for(9000)
    assert page.evaluate(height) == before, "貓離開後頁面沒有恢復"
    context.close()

    # 投「要」和「不要」，每一格畫面都要一樣
    def film(choice: str) -> list[str]:
        context, page = open_cat_page(browser, "/r/TSTCAT", frozen=True)
        button = page.get_by_role("button", name=choice, exact=True)
        # 每次撥 160 毫秒，剛好是整數格畫面，兩次拍攝才會對齊
        for _ in range(40):
            page.wait_for_timeout(100)
            if button.is_visible():
                break
            page.clock.run_for(160)
        page.evaluate("Math.random = () => 0.4")
        page.wait_for_timeout(900)  # 進場的 CSS 動畫不受測試的時間控制，等它停
        page.clock.run_for(1600)
        with page.expect_response("**/vote"):
            button.click()
        expect(page.get_by_role("img", name="已投票")).to_be_visible()
        page.wait_for_timeout(200)
        assert wait_for_cat(page, 2000), f"投「{choice}」後貓沒有出來"
        frames = []
        for _ in range(48):
            page.clock.run_for(96)
            frames.append(page.evaluate("""() => {
                const canvas = document.querySelector('.egg-cat canvas');
                return getComputedStyle(canvas).visibility + canvas.style.transform + canvas.toDataURL();
            }"""))
        assert not page.evaluate(CAT_VISIBLE), "吞完票沒有離開"
        context.close()
        return frames

    assert film("要") == film("不要"), "貓的動作洩漏了投票內容"

    # 人數剛好夠了，貓才走到「揭曉」按鈕上面
    turnout = [2]
    context, page = open_cat_page(browser, "/manage/TSTCAT?k=owner", turnout)
    reveal = page.get_by_role("button", name="揭曉")
    expect(reveal).to_be_disabled()
    turnout[0] = 3
    for _ in range(60):
        page.clock.run_for(500)
        page.wait_for_timeout(20)
        if reveal.is_enabled():
            break
    expect(reveal).to_be_enabled()
    assert wait_for_cat(page, 3000), "可以揭曉時貓沒有出來"
    context.close()
    print("PASS: egg cat flow")


def run_receipt_quantity_flow(browser) -> None:
    """貼上收據後，數量在預覽和品項清單都看得到，開放認領和儲存時也帶著。"""
    receipts = {
        "JSON": '{"items":[{"name":"啤酒","price":240,"quantity":6},{"name":"鍋底","price":300,"quantity":1}],"total":540}',
        "CSV": "品項,價格,數量\n啤酒,240,6\n鍋底,300,\n總計,540",
    }
    for kind, text in receipts.items():
        context = browser.new_context(viewport={"width": 360, "height": 780}, reduced_motion="reduce")
        page = context.new_page()
        captured = []
        install_mock_routes(page, captured)
        quantity = page.get_by_text("6 個", exact=True)
        next_step = page.get_by_role("button", name="下一步")

        page.goto(f"{BASE_URL}/new?step=bill-items", wait_until="networkidle")
        page.get_by_label("房間名稱").fill("週五熱炒")
        page.get_by_role("button", name="AI 讀收據", exact=True).click()
        page.get_by_label("收據內容").fill(text)
        page.get_by_role("button", name="預覽").click()
        expect(quantity).to_be_visible()
        assert_aligned(page)
        maybe_shot(page, f"receipt_preview_{kind}.png")
        page.get_by_role("button", name="套用").click()
        expect(page.get_by_role("button", name="套用")).to_have_count(0)
        expect(quantity).to_be_visible()
        expect(page.get_by_text("1 個", exact=True)).to_have_count(0)
        assert_aligned(page)
        maybe_shot(page, f"receipt_items_{kind}.png")
        next_step.click()
        for name in ("甲", "乙"):
            page.get_by_label("新增名字").fill(name)
            page.get_by_label("新增名字").press("Enter")
        next_step.click()
        page.get_by_role("button", name="啤酒").click()
        page.get_by_role("checkbox", name="啤酒 開放認領").click()
        expect(page.get_by_role("textbox", name="啤酒 數量")).to_have_value("6")
        next_step.click()
        page.get_by_role("button", name="儲存").click()
        page.wait_for_url("**step=share**")
        beer = captured[0]["items"][0]
        assert (beer["name"], beer["price"], beer["claimable"], beer["quantity"]) == ("啤酒", 240, True, 6), (kind, beer)
        context.close()
    print("PASS: receipt quantity flow")


PAPER_CENTRE = """(name) => {
    const box = document.querySelector(`[data-paper="${name}"]`).getBoundingClientRect();
    return [box.x + box.width / 2, box.y + box.height / 2];
}"""


def drag_paper(page, name: str, dx: int, dy: int) -> None:
    """按住紙拖過去，還沒放手。"""
    x, y = page.evaluate(PAPER_CENTRE, name)
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + dx, y + dy, steps=6)
    page.clock.run_for(900)


def run_paper_cat_flow(browser) -> None:
    """建立房間的貓：自己出來扯收據，拖紙時出來看，演完都會走。"""
    label_y = """() => new DOMMatrix(getComputedStyle(
        document.querySelector('[data-paper="bill-label"]')).transform).m42"""
    context, page = open_cat_page(browser, "/new")
    page.get_by_role("button", name="分帳").wait_for()
    assert not page.evaluate(CAT_VISIBLE), "一進來就有貓"
    page.clock.run_for(4000)
    rest = page.evaluate(label_y)
    assert wait_for_cat(page, 20000), "建立房間的貓沒有出來"

    def pulled() -> float:
        page.clock.run_for(160)
        return page.evaluate(label_y) - rest

    assert max(pulled() for _ in range(40)) > 5, "貓沒有扯到收據"
    page.clock.run_for(8000)
    assert not page.evaluate(CAT_VISIBLE), "扯完沒有離開"
    assert abs(pulled()) < 3, "收據沒有回到原位"

    # 拖著玩不會進下一步。貓一次只有一隻，放手之後會走
    for name, dx, dy in (("bill", 30, 100), ("trip", -70, -30), ("signal", 150, -60)):
        drag_paper(page, name, dx, dy)
        assert page.evaluate(CAT_VISIBLE), f"拖 {name} 時貓沒有出來"
        page.mouse.up()
        page.clock.run_for(9000)
        assert not page.evaluate(CAT_VISIBLE), f"放開 {name} 之後貓沒有走"
        assert page.url.endswith("/new"), f"拖 {name} 跳到 {page.url}"

    # 紙團放開馬上又拿走，貓還露在外面，不能憑空消失
    drag_paper(page, "signal", 150, -60)
    page.mouse.up()
    page.clock.run_for(300)
    drag_paper(page, "signal", 150, -60)
    page.clock.run_for(7000)
    assert page.evaluate(CAT_VISIBLE), "紙團還拿在手上，貓憑空消失"
    page.mouse.up()
    page.clock.run_for(9000)
    assert not page.evaluate(CAT_VISIBLE), "紙團滾回來之後貓沒有走"

    # 傾斜手機，影子跟著偏
    shade = """() => new DOMMatrix(
        document.querySelector('[data-paper="trip-shade"]').style.transform).m41"""
    page.evaluate("dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta: 45, gamma: 0 }))")
    page.clock.run_for(3000)
    level = page.evaluate(shade)
    page.evaluate("dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta: 45, gamma: -40 }))")
    page.clock.run_for(3000)
    assert page.evaluate(shade) - level > 5, "手機傾斜，影子沒有動"
    context.close()

    # 貓掛在收據上時也按得到
    context, page = open_cat_page(browser, "/new")
    page.get_by_role("button", name="分帳").wait_for()
    page.clock.run_for(4000)
    rest = page.evaluate(label_y)
    assert wait_for_cat(page, 20000)
    while pulled() < 5:
        pass
    page.get_by_role("button", name="分帳").click()
    page.clock.run_for(1000)
    expect(page.get_by_label("房間名稱")).to_be_visible()
    context.close()
    print("PASS: paper cat flow")


NEW_ROOM_CHOICES = (("分帳", "bill-items"), ("旅行", "trip"), ("匿名投票", "signal"))


def run_new_room_scene_flow(browser) -> None:
    """建立房間頁的三個選項，每種螢幕大小都看得到、手指點得到。"""
    choices = NEW_ROOM_CHOICES
    for width, height in ((360, 640), (390, 844), (1280, 800), (844, 390), (667, 375), (568, 320)):
        context = browser.new_context(viewport={"width": width, "height": height}, has_touch=True)
        page = context.new_page()
        page.goto(f"{BASE_URL}/new", wait_until="networkidle")
        page.wait_for_timeout(1500)
        assert page.evaluate(
            "document.documentElement.scrollWidth <= innerWidth"
            " && document.documentElement.scrollHeight <= innerHeight"
        ), f"{width}x{height} 可以捲動"
        for label, _ in choices:
            box = page.get_by_role("button", name=label, exact=True).bounding_box()
            assert box["x"] >= 0 and box["y"] >= 0, f"{width}x{height} 的「{label}」超出畫面"
            assert box["x"] + box["width"] <= width and box["y"] + box["height"] <= height, (
                f"{width}x{height} 的「{label}」超出畫面"
            )
        back = page.get_by_role("button", name="上一頁").first.bounding_box()
        bill = page.get_by_role("button", name="分帳", exact=True).bounding_box()
        assert back["x"] + back["width"] <= bill["x"], f"{width}x{height} 的上一頁疊在收據上"
        # 收據從上到下都拖得到，沒有別的東西蓋著
        covered = page.evaluate(
            """([x, bottom]) => {
                const hits = [];
                for (let y = 4; y < bottom - 4; y += 6) {
                    if (!document.elementFromPoint(x, y)?.closest('[data-paper="bill"]')) hits.push(y);
                }
                return hits;
            }""",
            [bill["x"] + bill["width"] / 2, bill["y"] + bill["height"]],
        )
        assert not covered, f"{width}x{height} 的收據有地方被蓋住：{covered}"
        maybe_shot(page, f"new-room-{width}.png")
        for label, step in choices:
            page.get_by_role("button", name=label, exact=True).tap()
            page.wait_for_url(f"**/new?step={step}")
            page.get_by_role("button", name="上一頁").first.click()
            page.wait_for_url("**/new")
        # 紙團也按得到
        x, y = page.evaluate(PAPER_CENTRE, "signal")
        page.touchscreen.tap(x, y)
        page.wait_for_url("**/new?step=signal")
        context.close()
    print("PASS: new room scene flow")


def run_new_room_edge_flow(browser) -> None:
    """建立房間頁：鍵盤、關閉動態效果、轉向、瀏覽器畫不出紙時都選得到。"""
    choices = NEW_ROOM_CHOICES
    context = browser.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
    page = context.new_page()
    for tabs, (label, step) in enumerate(choices, start=2):
        page.goto(f"{BASE_URL}/new", wait_until="networkidle")
        for _ in range(tabs):
            page.keyboard.press("Tab")
        assert page.evaluate("document.activeElement.textContent") == label
        page.keyboard.press("Enter")
        page.wait_for_url(f"**/new?step={step}")

    # 關閉動態效果時，停著就不再重畫，拖完也會停下來
    page.goto(f"{BASE_URL}/new", wait_until="networkidle")

    def frames() -> int:
        page.wait_for_timeout(2500)
        return page.evaluate("""async () => {
            let count = 0;
            const { requestAnimationFrame: real } = window;
            window.requestAnimationFrame = (run) => { count += 1; return real(run); };
            await new Promise((done) => setTimeout(done, 1000));
            window.requestAnimationFrame = real;
            return count;
        }""")

    assert frames() == 0, "關閉動態效果，停著還在重畫"
    x, y = page.evaluate(PAPER_CENTRE, "trip")
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - 60, y, steps=4)
    page.wait_for_timeout(300)
    moved = page.evaluate("new DOMMatrix(document.querySelector('[data-paper=\"trip-label\"]').style.transform).m41")
    assert moved < -10, "停下來之後拖不動"
    page.mouse.up()
    assert frames() == 0, "關閉動態效果，拖完還在重畫"
    context.close()

    # 進場到一半、選了之後，手機轉向都不影響
    context, page = open_cat_page(browser, "/new")
    vote = page.get_by_role("button", name="匿名投票")
    vote.wait_for()
    opacity = "Number(getComputedStyle(document.querySelector('[data-paper=\"signal-label\"]')).opacity)"
    page.set_viewport_size({"width": 360, "height": 760})
    page.wait_for_timeout(200)
    page.clock.run_for(200)
    assert page.evaluate(opacity) == 1, "進場時轉向，「匿名投票」看不見"
    page.clock.run_for(3000)

    # 拖著字玩不會選到
    box = vote.bounding_box()
    page.mouse.move(box["x"] + 20, box["y"] + 10)
    page.mouse.down()
    page.mouse.move(box["x"] + 90, box["y"] - 40, steps=5)
    page.clock.run_for(300)
    page.mouse.up()
    page.clock.run_for(3000)
    assert page.url.endswith("/new"), "拖「匿名投票」直接選到了"

    page.get_by_role("button", name="旅行").click()
    page.clock.run_for(100)
    page.set_viewport_size({"width": 760, "height": 360})
    page.wait_for_timeout(200)
    page.clock.run_for(800)
    page.wait_for_url("**/new?step=trip")
    context.close()

    # 瀏覽器畫不出紙，三個選項照樣選得到
    context = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True)
    page = context.new_page()
    page.add_init_script("delete CanvasRenderingContext2D.prototype.createConicGradient")
    for label, step in choices:
        page.goto(f"{BASE_URL}/new", wait_until="networkidle")
        assert page.evaluate(opacity) == 1, "畫不出紙時，「匿名投票」看不見"
        maybe_shot(page, "new-room-plain.png")
        page.get_by_role("button", name=label, exact=True).tap()
        page.wait_for_url(f"**/new?step={step}")
    context.close()
    print("PASS: new room edge flow")


def run_reveal_cat_flow(browser) -> None:
    """開著頁面時揭曉，由貓把結果吐出來；怎樣都要看得到結果。"""
    for outcome, label in (("passed", "成立"), ("failed", "不成立")):
        question = {"id": f"q-{outcome}", "text": "該散了嗎", "status": "voting", "myAnswer": "yes"}
        room = {"code": "TSTCAT", "name": "週五聚餐", "type": "signal", "status": "open"}

        def reveal_while_open(**options):
            question.update(status="voting")
            context = browser.new_context(viewport={"width": 360, "height": 780}, **options)
            page = context.new_page()
            page.route("**/api/**", lambda route: route.fulfill(json={"room": room, "questions": [question]}))
            page.clock.install(time=0)
            page.goto(f"{BASE_URL}/r/TSTCAT")
            page.get_by_role("img", name="已投票").wait_for()
            question.update(status="revealed", outcome=outcome, closingText="收一收")
            card = page.locator(".reveal-card")
            for _ in range(200):
                page.clock.run_for(160)
                page.wait_for_timeout(5)
                if card.count():
                    break
            return context, page, card.get_by_text(label, exact=True)

        context, page, result = reveal_while_open()
        assert not result.is_visible(), "貓還沒吐，結果就出來了"
        assert wait_for_cat(page, 1500), "揭曉時貓沒有出來"
        page.clock.run_for(4000)
        expect(result).to_be_visible()
        expect(page.get_by_text("收一收")).to_be_visible()
        page.clock.run_for(8000)
        assert page.locator(".reveal-card").evaluate("""(card) => {
            const box = card.getBoundingClientRect();
            const cats = [...document.querySelectorAll('.egg-cat canvas')]
                .filter((el) => getComputedStyle(el).visibility === 'visible')
                .map((el) => el.getBoundingClientRect());
            const [x, y] = [cats[0]?.x + 130, cats[0]?.y + 130];
            return cats.length === 1 && x > box.x && x < box.right && y > box.y && y < box.bottom;
        }"""), "貓沒有留在卡片裡"
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "頁面可以橫向捲動"

        # 重新整理後直接看到結果，不再演一次
        page.reload()
        page.get_by_text("收一收").wait_for()
        expect(page.locator(".reveal-card").get_by_text(label, exact=True)).to_be_visible()
        expect(page.locator(".reveal-card .mascot")).to_have_count(1)
        context.close()

        # 點一下就不用等
        context, page, result = reveal_while_open()
        assert not result.is_visible()
        page.mouse.click(180, 700)
        expect(result).to_be_visible()
        context.close()

        # 關閉動態效果時直接顯示
        context, page, result = reveal_while_open(reduced_motion="reduce")
        expect(result).to_be_visible()
        expect(page.locator(".reveal-card .mascot")).to_have_count(1)
        context.close()
    print("PASS: reveal cat flow")


def run_first_visit_flow(browser) -> None:
    """第一次用的人會卡住的地方。"""
    context = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    page = context.new_page()
    templates = [
        {"id": "00000000-0000-4000-8000-000000000001", "text": "該散了嗎", "defaultThresholdPct": 50},
        {"id": "00000000-0000-4000-8000-000000000002", "text": "要續攤嗎", "defaultThresholdPct": 50},
    ]
    room = {"code": "TSTNEW", "name": "週五聚餐", "type": "signal", "status": "open"}
    question = {"id": "q-1", "text": "該散了嗎", "status": "voting", "myAnswer": None, "turnout": 2}

    def handle(route) -> None:
        if "/templates" in route.request.url:
            route.fulfill(json={"templates": templates})
        else:
            route.fulfill(json={"room": room, "questions": [question]})

    page.route("**/api/**", handle)

    # 打了名字沒按新增，下一步也要算進去
    page.goto(f"{BASE_URL}/new?step=bill-items")
    page.get_by_label("房間名稱").fill("週五聚餐")
    page.get_by_role("button", name="下一步").tap()
    name = page.get_by_label("新增名字")
    for member in ("阿明", "小美"):
        name.fill(member)
        name.press("Enter")
    name.fill("小美")
    page.get_by_role("button", name="下一步").tap()
    expect(name).to_be_visible()  # 名字重複，留在原本的步驟
    name.fill("阿珠")
    page.get_by_role("button", name="下一步").tap()
    expect(name).to_have_count(0)
    page.get_by_role("button", name="下一步").tap()
    expect(page.get_by_text("阿珠")).to_be_visible()

    # 題目選單每一項都點得到
    page.get_by_role("switch", name="匿名投票").tap()
    page.wait_for_timeout(400)
    page.get_by_role("button", name="選擇題目 1 模板").tap()
    page.wait_for_timeout(400)
    # 不能先用 tap 試，它會自己捲動，把被切掉的問題蓋住
    for item in ("該散了嗎", "要續攤嗎", "自訂"):
        assert page.get_by_role("menuitem", name=item).evaluate("""(el) => {
            const box = el.getBoundingClientRect();
            const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return el.contains(hit);
        }"""), f"選單的「{item}」被擋住了"
    page.get_by_role("menuitem", name="要續攤嗎").tap()
    expect(page.get_by_label("題目 1", exact=True)).to_have_value("要續攤嗎")

    # 手機點停用的揭曉，看得到原因
    page.goto(f"{BASE_URL}/manage/TSTNEW?k=owner")
    reveal = page.get_by_role("button", name="揭曉")
    expect(reveal).to_be_disabled()
    box = reveal.bounding_box()
    page.touchscreen.tap(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(page.get_by_role("tooltip")).to_have_css("opacity", "1")

    # 只有一題時，結果卡也要寫題目
    question.update(status="revealed", outcome="failed", closingText="這次先不要")
    page.goto(f"{BASE_URL}/r/TSTNEW")
    expect(page.get_by_text("不成立")).to_be_visible()
    expect(page.get_by_text("該散了嗎")).to_be_visible()
    context.close()
    print("PASS: first visit flow")


def make_trip_api():
    """假的旅行房間：記住花費、付款紀錄、收款帳號、名單與結算方式。"""
    state = {
        "status": "open",
        "members": [
            {"id": "m-0", "name": "阿義", "isActive": True},
            {"id": "m-1", "name": "小華", "isActive": True},
            {"id": "m-2", "name": "小美", "isActive": True},
        ],
        "nextMember": 3,
        "method": "net",
        "items": [],
        "payments": [],
        "member_payments": {},
        "requests": [],
        "delayPatchMs": 0,
        "failNextActivePatch": False,
        "held": None,  # 放一個 list 就先扣住名單的請求，模擬很慢的網路
    }

    def trip(is_owner: bool):
        members = [
            {
                **member,
                "paid": 0,
                "share": 0,
                "sent": 0,
                "received": 0,
                "payment": state["member_payments"].get(member["id"]),
            }
            for member in state["members"]
        ]
        by_id = {m["id"]: m for m in members}
        items = []
        for item in state["items"]:
            weights = {m["id"]: item["weights"].get(m["id"], 0) for m in state["members"]}
            count = sum(weights.values())
            shares = {k: item["price"] * w / count for k, w in weights.items()}
            items.append({
                "id": item["id"],
                "name": item["name"],
                "price": item["price"],
                "currency": item.get("currency", "TWD"),
                "originalAmount": item.get("originalAmount"),
                "exchangeRate": item.get("exchangeRate"),
                "payerMemberId": item["payerId"],
                "editorMemberId": item["editorId"],
                "revision": item["revision"],
                "splitMode": item["splitMode"],
                "shares": shares,
                "weights": weights,
            })
            for member in members:
                member["share"] += shares[member["id"]]
                member["paid"] += item["price"] if item["payerId"] == member["id"] else 0
        for p in state["payments"]:
            by_id[p["fromMemberId"]]["sent"] += p["amount"]
            by_id[p["toMemberId"]]["received"] += p["amount"]
        for member in members:
            member["balance"] = member["paid"] - member["share"] + member["sent"] - member["received"]
        owed = {}
        for item in items:
            for member_id, share in item["shares"].items():
                pair = (member_id, item["payerMemberId"])
                owed[pair] = owed.get(pair, 0) + share
        for p in state["payments"]:
            pair = (p["toMemberId"], p["fromMemberId"])
            owed[pair] = owed.get(pair, 0) + p["amount"]
        direct = [
            {"fromMemberId": a, "toMemberId": b, "amount": owed.get((a, b), 0) - owed.get((b, a), 0)}
            for a in by_id for b in by_id
        ]
        creditors = sorted(
            [{"id": m["id"], "left": m["balance"]} for m in members if m["balance"] > 0],
            key=lambda x: -x["left"],
        )
        debtors = sorted(
            [{"id": m["id"], "left": -m["balance"]} for m in members if m["balance"] < 0],
            key=lambda x: -x["left"],
        )
        transfers = []
        c = 0
        for debtor in debtors:
            while debtor["left"] > 0 and c < len(creditors):
                creditor = creditors[c]
                amount = min(debtor["left"], creditor["left"])
                transfers.append({
                    "fromMemberId": debtor["id"],
                    "toMemberId": creditor["id"],
                    "amount": amount,
                })
                debtor["left"] -= amount
                creditor["left"] -= amount
                if creditor["left"] == 0:
                    c += 1
        payments = [
            {
                "id": p["id"],
                "fromMemberId": p["fromMemberId"],
                "toMemberId": p["toMemberId"],
                "amount": p["amount"],
                "editorMemberId": p["editorMemberId"],
                "revision": p["revision"],
            }
            for p in state["payments"]
        ]
        return {
            "isOwner": is_owner,
            "settlementMethod": state["method"],
            "members": members,
            "items": items,
            "payments": payments,
            "transfers": transfers if state["method"] == "net" else sorted(
                [t for t in direct if t["amount"] > 0], key=lambda t: -t["amount"]
            ),
            "total": sum(item["price"] for item in items),
        }

    def handle(route):
        req = route.request
        path, _, query = req.url.partition("?")
        params = dict(part.split("=", 1) for part in query.split("&") if "=" in part)
        body = json.loads(req.post_data) if req.post_data else None
        is_owner = req.headers.get("x-owner-key") == "owner"
        room = {"code": "TRPAAA", "name": "花蓮三天兩夜", "type": "trip", "status": state["status"]}
        if req.method == "GET":
            route.fulfill(json={"room": room, "questions": [], "trip": trip(is_owner)})
            return
        if state["held"] is not None and "/members" in path:
            state["held"].append(route)
            return
        state["requests"].append((req.method, path.split("/api")[1], body))
        if path.endswith("/api/rooms"):
            route.fulfill(status=201, json={"room": room, "ownerKey": "owner"})
            return
        if state["status"] != "open":
            route.fulfill(status=409, json={"error": "room_closed"})
            return
        if path.endswith("/manage/settlement"):
            if not is_owner:
                route.fulfill(status=403, json={"error": "forbidden"})
                return
            if state["payments"] and body["method"] != state["method"] and "confirmed" not in body:
                route.fulfill(status=409, json={"error": "payments_exist"})
                return
            state["method"] = body["method"]
            route.fulfill(json={"status": "ok", "settlementMethod": state["method"]})
            return
        if path.endswith("/account"):
            member_id = path.rsplit("/members/", 1)[1].split("/", 1)[0]
            actor_id = body.get("actorId")
            if not is_owner and actor_id != member_id:
                route.fulfill(status=403, json={"error": "forbidden"})
                return
            if state["member_payments"].get(member_id) != body["previous"]:
                route.fulfill(status=409, json={"error": "conflict"})
                return
            state["member_payments"][member_id] = body["payment"]
            route.fulfill(json={"id": member_id})
            return
        if path.endswith("/members") and req.method == "POST":
            name = (body.get("name") or "").strip()
            if any(m["name"] == name for m in state["members"]):
                route.fulfill(status=409, json={"error": "duplicate_name"})
                return
            member_id = f"m-{state['nextMember']}"
            state["nextMember"] += 1
            state["members"].append({"id": member_id, "name": name, "isActive": True})
            for item in state["items"]:
                item["weights"][member_id] = 0
            route.fulfill(status=201, json={"id": member_id})
            return
        if "/members/" in path and req.method == "PATCH":
            if state["delayPatchMs"] > 0:
                time.sleep(state["delayPatchMs"] / 1000)
            if "isActive" in body and state["failNextActivePatch"]:
                state["failNextActivePatch"] = False
                route.fulfill(status=500, json={"error": "internal_error"})
                return
            member_id = path.rsplit("/", 1)[1]
            target = next((m for m in state["members"] if m["id"] == member_id), None)
            if target is None:
                route.fulfill(status=404, json={"error": "member_not_found"})
                return
            if "name" in body:
                next_name = (body["name"] or "").strip()
                if next_name != target["name"] and any(m["name"] == next_name for m in state["members"]):
                    route.fulfill(status=409, json={"error": "duplicate_name"})
                    return
                target["name"] = next_name
            if "isActive" in body:
                target["isActive"] = bool(body["isActive"])
            route.fulfill(json={**target})
            return
        if "/payments" in path:
            if req.method == "POST":
                editor_id = body.get("editorId")
                if not is_owner and editor_id != body["fromMemberId"]:
                    route.fulfill(status=403, json={"error": "forbidden"})
                    return
                pay_id = f"p-{len(state['requests'])}"
                state["payments"].append({
                    "id": pay_id,
                    "fromMemberId": body["fromMemberId"],
                    "toMemberId": body["toMemberId"],
                    "amount": body["amount"],
                    "editorMemberId": editor_id,
                    "revision": 1,
                })
                route.fulfill(status=201, json={"id": pay_id})
                return
            pay_id = path.rsplit("/", 1)[1]
            index = next((i for i, p in enumerate(state["payments"]) if p["id"] == pay_id), None)
            if index is None:
                route.fulfill(status=404, json={"error": "payment_not_found"})
                return
            existing = state["payments"][index]
            actor_id = params.get("actorId") if req.method == "DELETE" else body.get("editorId")
            revision = int(params["revision"])
            if revision != existing["revision"]:
                route.fulfill(status=409, json={"error": "conflict"})
                return
            if not is_owner and actor_id not in (existing["fromMemberId"], existing["toMemberId"]):
                route.fulfill(status=403, json={"error": "forbidden"})
                return
            if req.method == "PUT":
                if not is_owner and actor_id not in (body["fromMemberId"], body["toMemberId"]):
                    route.fulfill(status=403, json={"error": "forbidden"})
                    return
                state["payments"][index] = {
                    **existing,
                    "fromMemberId": body["fromMemberId"],
                    "toMemberId": body["toMemberId"],
                    "amount": body["amount"],
                    "editorMemberId": actor_id,
                    "revision": revision + 1,
                }
            else:
                state["payments"].pop(index)
            route.fulfill(json={"id": pay_id})
            return
        if body and "exchangeRate" in body:
            twd = Decimal(str(body["originalAmount"])) * Decimal(str(body["exchangeRate"]))
            body = {**body, "price": int(twd.quantize(Decimal(1), rounding=ROUND_HALF_UP))}
        if req.method == "POST":
            item_id = f"i-{len(state['requests'])}"
            weights = {m["id"]: body["weights"].get(m["id"], 0) for m in state["members"]}
            state["items"].append({"id": item_id, "revision": 1, **{**body, "weights": weights}})
            route.fulfill(status=201, json={"id": item_id})
            return
        item_id = path.rsplit("/", 1)[1]
        index = next((i for i, item in enumerate(state["items"]) if item["id"] == item_id), None)
        if index is None:
            route.fulfill(status=404, json={"error": "item_not_found"})
            return
        revision = int(params["revision"])
        if revision != state["items"][index]["revision"]:
            route.fulfill(status=409, json={"error": "conflict"})
            return
        if req.method == "PUT":
            weights = {m["id"]: body["weights"].get(m["id"], 0) for m in state["members"]}
            state["items"][index] = {"id": item_id, **{**body, "weights": weights}, "revision": revision + 1}
        else:
            state["items"].pop(index)
        route.fulfill(json={"id": item_id})

    return state, handle


def run_trip_new_flow(browser) -> None:
    """建立旅行房間到分享頁。"""
    state, handle = make_trip_api()
    context = browser.new_context(viewport={"width": 390, "height": 844})
    context.route("**/api/**", handle)
    page = context.new_page()

    # 從建立房間頁進來。打了名字沒按新增，也算進名單
    page.goto(f"{BASE_URL}/new", wait_until="networkidle")
    page.get_by_role("button", name="旅行").click()
    page.wait_for_url("**/new?step=trip")
    page.get_by_role("button", name="儲存").click()
    expect(page.get_by_text("填房間名稱")).to_be_visible()
    expect(page.get_by_text("至少 2 人")).to_be_visible()
    page.get_by_label("房間名稱").fill("花蓮三天兩夜")
    for name in ("阿義", "小華"):
        page.get_by_label("新增名字").fill(name)
        page.get_by_label("新增名字").press("Enter")
    page.get_by_label("新增名字").fill("小美")
    assert_aligned(page)
    maybe_shot(page, "trip-new.png")
    # 連按兩下只建一間
    page.get_by_role("button", name="儲存").dblclick()
    page.wait_for_url("**/new?step=share&code=TRPAAA")
    assert state["requests"][0] == ("POST", "/rooms", {
        "type": "trip", "name": "花蓮三天兩夜",
        "members": [{"name": "阿義"}, {"name": "小華"}, {"name": "小美"}]}), state["requests"]
    assert len(state["requests"]) == 1, state["requests"]

    # 房主金鑰已存在手機，但分享頁和最近的房間都沒有「房主頁面」
    assert page.evaluate("localStorage.getItem('signal:owner-key:TRPAAA')") == "owner"
    assert page.evaluate("localStorage.getItem('signal:room-type:TRPAAA')") == "trip"
    expect(page.get_by_role("link", name="前往房間")).to_be_visible()
    expect(page.get_by_role("link", name="房主頁面")).to_have_count(0)
    expect(page.get_by_role("button", name="複製房主連結")).to_have_count(0)
    maybe_shot(page, "trip-share.png")
    page.get_by_role("link", name="前往房間").click()
    page.wait_for_url("**/r/TRPAAA")
    expect(page.get_by_role("radio", name="小美")).to_be_visible()

    # 重新整理分享頁和首頁最近的房間，也沒有房主頁面
    page.goto(f"{BASE_URL}/new?step=share&code=TRPAAA", wait_until="networkidle")
    expect(page.get_by_role("link", name="前往房間")).to_be_visible()
    expect(page.get_by_role("link", name="房主頁面")).to_have_count(0)
    page.goto(BASE_URL, wait_until="networkidle")
    page.get_by_role("textbox").first.focus()
    expect(page.get_by_text("TRPAAA")).to_be_visible()
    expect(page.get_by_text("房主頁面")).to_have_count(0)
    context.close()
    print("PASS: trip new flow")


def run_trip_flow(browser) -> None:
    """兩支手機一起記花費。"""
    state, handle = make_trip_api()
    context = browser.new_context(viewport={"width": 390, "height": 844})
    context.route("**/api/**", handle)
    page = context.new_page()
    page.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
    expect(page.get_by_role("radio", name="阿義")).to_be_visible()
    assert_aligned(page)
    page.get_by_role("radio", name="阿義").click()
    expect(page.get_by_text("沒有花費")).to_be_visible()
    expect(page.get_by_text("結算")).to_have_count(0)
    maybe_shot(page, "trip-empty.png")

    # 付款人預設自己，全部人平分，填名稱和價格就能存
    page.get_by_role("button", name="新增花費").click()
    dialog = page.get_by_role("dialog")
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog.get_by_text("填花費名稱")).to_be_visible()
    dialog.get_by_label("花費名稱").fill("民宿")
    dialog.get_by_label("價格").fill("3000")
    price = dialog.get_by_label("價格")
    expect(price).to_have_value("3,000")
    # 邊打邊加逗號，在中間加字和刪字，游標都留在原地
    price.press("Home")
    price.press("ArrowRight")
    price.press_sequentially("45")
    expect(price).to_have_value("345,000")
    price.press("Backspace")
    price.press("Backspace")
    expect(price).to_have_value("3,000")
    # 游標在逗號右邊按倒退、在左邊按刪除，刪的都是旁邊的數字
    price.fill("12345")
    price.press("End")
    for _ in range(3):
        price.press("ArrowLeft")
    price.press("Backspace")
    expect(price).to_have_value("1,345")
    price.press("Delete")
    expect(price).to_have_value("145")
    # 貼上很長的數字不會壞掉
    price.fill("9999999999999999")
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog.get_by_text("0 到 100000 的整數")).to_be_visible()
    price.fill("3000")
    expect(dialog.get_by_role("button", name="付款人 阿義")).to_be_visible()
    expect(dialog.get_by_role("button", name="分攤 平分 3 人")).to_be_visible()
    expect(dialog.get_by_text("最後編輯")).to_have_count(0)
    assert_aligned(page)
    maybe_shot(page, "trip-add.png")
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog).to_have_count(0)
    expect(page.get_by_text("已儲存")).to_be_visible()
    everyone = {"m-0": 1, "m-1": 1, "m-2": 1}
    assert state["requests"][-1] == ("POST", "/rooms/TRPAAA/items", {
        "name": "民宿", "price": 3000, "payerId": "m-0", "editorId": "m-0",
        "splitMode": "equal", "weights": everyone}), state["requests"][-1]

    # 朋友也能記，付款人和分攤展開來改
    friend_context = browser.new_context(viewport={"width": 360, "height": 740})
    friend_context.route("**/api/**", handle)
    friend = friend_context.new_page()
    friend.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
    friend.get_by_role("radio", name="小美").click()
    friend.get_by_role("button", name="新增花費").click()
    sheet = friend.get_by_role("dialog")
    sheet.get_by_label("花費名稱").fill("火車票")
    sheet.get_by_label("價格").fill("1200")
    sheet.get_by_role("button", name="付款人 小美").click()
    assert_aligned(friend)
    friend.wait_for_timeout(300)
    maybe_shot(friend, "trip-payer.png")
    sheet.get_by_role("radio", name="小華").click()
    expect(sheet.get_by_role("button", name="付款人 小華")).to_be_visible()
    expect(sheet.get_by_role("radio")).to_have_count(0)
    sheet.get_by_role("button", name="分攤 平分 3 人").click()
    sheet.get_by_role("checkbox", name="分攤 小美").click()
    expect(sheet.get_by_role("button", name="分攤 平分 2 人")).to_be_visible()
    friend.wait_for_timeout(300)
    assert_aligned(friend)
    # 名單只能上下捲，不能左右捲，不然名字會被切掉
    assert sheet.evaluate("""el => [...el.querySelectorAll('*')].every(
        e => !['auto', 'scroll'].includes(getComputedStyle(e).overflowX) || e.scrollWidth <= e.clientWidth)"""), "花費視窗會左右捲"
    maybe_shot(friend, "trip-split.png")
    # 全部取消勾選存不進去
    sheet.get_by_role("checkbox", name="分攤 阿義").click()
    sheet.get_by_role("checkbox", name="分攤 小華").click()
    sheet.get_by_role("button", name="儲存").click()
    expect(sheet.get_by_text("至少要有一個人")).to_be_visible()
    sheet.get_by_role("checkbox", name="分攤 阿義").click()
    sheet.get_by_role("checkbox", name="分攤 小華").click()
    sheet.get_by_role("button", name="儲存").click()
    expect(sheet).to_have_count(0)
    assert state["requests"][-1][2] == {
        "name": "火車票", "price": 1200, "payerId": "m-1", "editorId": "m-2",
        "splitMode": "equal", "weights": {"m-0": 1, "m-1": 1, "m-2": 0}}, state["requests"][-1]

    # 自己的結算在最上面，點「結算」看全部
    expect(friend.get_by_label("結算")).to_contain_text("小美→阿義")
    expect(friend.get_by_label("結算")).not_to_contain_text("小華")
    assert_aligned(friend)
    maybe_shot(friend, "trip-room.png")
    friend.get_by_role("button", name="結算").click()
    expect(friend.get_by_role("heading", name="結算")).to_be_visible()
    rows = friend.get_by_label("結算").locator(".ticket-row")
    expect(rows).to_have_count(2)
    expect(rows.first).to_contain_text("小美→阿義")
    expect(rows.last).to_contain_text("小華→阿義")
    expect(friend.get_by_label("名單")).to_contain_text("付款")
    assert_aligned(friend)
    maybe_shot(friend, "trip-settle.png")
    # 重新整理還在結算，手機返回鍵和上一頁都回到花費
    friend.reload(wait_until="networkidle")
    expect(friend.get_by_role("heading", name="結算")).to_be_visible()
    friend.go_back()
    expect(friend.get_by_role("heading", name="花蓮三天兩夜")).to_be_visible()
    friend.get_by_role("button", name="結算").click()
    friend.get_by_role("button", name="上一頁").click()
    expect(friend.get_by_role("button", name="新增花費")).to_be_visible()
    friend.get_by_role("button", name="上一頁").click()
    expect(friend.get_by_role("radio", name="小美")).to_be_checked()
    friend.get_by_role("radio", name="小美").click()

    # 另一支手機會自己更新，也能改別人記的
    page.get_by_role("button", name="火車票").click(timeout=10000)
    expect(dialog.get_by_text("最後編輯")).to_be_visible()
    # 同時有人先改了：不蓋掉，換成最新的內容
    friend.get_by_role("button", name="火車票").click()
    sheet.get_by_label("價格").fill("1500")
    sheet.get_by_role("button", name="儲存").click()
    expect(sheet).to_have_count(0)
    dialog.get_by_label("價格").fill("9")
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog.get_by_text("內容已變更，請重新確認")).to_be_visible()
    expect(dialog.get_by_label("價格")).to_have_value("1,500")
    assert state["items"][1]["price"] == 1500, state["items"]
    dialog.get_by_role("button", name="分攤 平分 2 人").click()
    page.wait_for_timeout(300)
    assert_aligned(page)
    maybe_shot(page, "trip-edit.png")
    # 按比例：每個人幾份
    dialog.get_by_role("button", name="平分", exact=True).click()
    dialog.get_by_role("button", name="增加分攤 阿義 份數").click()
    expect(dialog.get_by_role("button", name="分攤 按比例 2 人")).to_be_visible()
    assert_aligned(page)
    maybe_shot(page, "trip-ratio.png")
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog).to_have_count(0)
    assert state["items"][1]["weights"] == {"m-0": 2, "m-1": 1, "m-2": 0}, state["items"][1]
    assert state["items"][1]["editorId"] == "m-0", state["items"][1]

    # 刪除要確認。取消會回到花費視窗，改到一半的還在
    page.get_by_role("button", name="新增花費").click()
    dialog.get_by_label("花費名稱").fill("打錯的")
    dialog.get_by_label("價格").fill("1")
    dialog.get_by_role("button", name="儲存").click()
    page.get_by_role("button", name="打錯的").click()
    dialog.get_by_label("價格").fill("2")
    click_to_confirm(page, dialog.get_by_role("button", name="刪除"))
    expect(page.get_by_role("dialog", name="刪除花費確認")).to_contain_text("打錯的")
    maybe_shot(page, "trip-delete.png")
    dialog.get_by_role("button", name="取消").click()
    expect(dialog.get_by_label("價格")).to_have_value("2")
    assert state["requests"][-1][0] == "POST", state["requests"][-1]
    # 同一個位置連按兩下，只會打開確認，不會刪掉也不會關掉
    box = dialog.get_by_role("button", name="刪除").bounding_box()
    page.mouse.dblclick(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.wait_for_timeout(500)
    expect(page.get_by_role("dialog", name="刪除花費確認")).to_be_visible()
    assert state["requests"][-1][0] == "POST", state["requests"][-1]
    # 確認的時候別人改過，先看最新的內容，不直接刪
    state["items"][-1].update(price=88, revision=2)
    dialog.get_by_role("button", name="刪除").click()
    expect(dialog.get_by_text("內容已變更，請重新確認")).to_be_visible()
    expect(dialog.get_by_label("價格")).to_have_value("88")
    dialog.get_by_role("button", name="刪除").click()
    dialog.get_by_role("button", name="刪除").click()
    expect(dialog).to_have_count(0)
    expect(page.get_by_text("打錯的")).to_have_count(0)

    # 正在改的花費在別處被刪掉，視窗留著，存的時候才說
    page.get_by_role("button", name="火車票").click()
    state["items"].pop()
    page.wait_for_timeout(5500)
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog.get_by_text("花費已刪除")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.get_by_role("button", name="火車票")).to_have_count(0)

    # 新增時斷網，不知道有沒有存進去，視窗留著
    page.route("**/api/rooms/TRPAAA/items", lambda route: route.abort())
    page.get_by_role("button", name="新增花費").click()
    dialog.get_by_label("花費名稱").fill("計程車")
    dialog.get_by_label("價格").fill("300")
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog.get_by_text("花費可能已儲存")).to_be_visible()
    page.keyboard.press("Escape")
    # 伺服器出錯時一樣不確定
    page.unroute("**/api/rooms/TRPAAA/items")
    page.route("**/api/rooms/TRPAAA/items", lambda route: route.fulfill(status=500, json={"error": "internal_error"}))
    page.get_by_role("button", name="新增花費").click()
    dialog.get_by_label("花費名稱").fill("計程車")
    dialog.get_by_label("價格").fill("300")
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog.get_by_text("花費可能已儲存")).to_be_visible()
    # 手機返回鍵只關視窗，還在房間裡。再打開也一樣
    page.go_back()
    expect(dialog).to_have_count(0)
    expect(page.get_by_role("heading", name="花蓮三天兩夜")).to_be_visible()
    page.get_by_role("button", name="民宿").click()
    page.go_back()
    expect(dialog).to_have_count(0)
    expect(page.get_by_role("button", name="新增花費")).to_be_visible()
    # 視窗關掉之後，上一頁直接回到選身分，不會多按一次
    page.get_by_role("button", name="民宿").click()
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    page.get_by_role("button", name="上一頁").click()
    expect(page.get_by_role("radio", name="阿義")).to_be_checked()
    page.get_by_role("radio", name="阿義").click()

    # 管理員關閉的房間只能看
    state["status"] = "closed"
    expect(page.get_by_text("房間已關閉")).to_be_visible(timeout=10000)
    expect(page.get_by_role("button", name="新增花費")).to_have_count(0)
    expect(page.get_by_role("button", name="民宿")).to_have_count(0)
    friend_context.close()
    context.close()
    print("PASS: trip flow")


def assert_no_hscroll(page, label: str) -> None:
    overflow = page.evaluate(
        "() => document.documentElement.scrollWidth - document.documentElement.clientWidth"
    )
    assert overflow <= 0, f"{label} 有橫向捲軸（超出 {overflow}px）"


def run_trip_payments_flow(browser) -> None:
    """旅行付款紀錄與收款帳號：房主辨識、帳號複製、代填、多付反轉、併發衝突、刪除確認與 360px。"""
    state, handle = make_trip_api()
    owner_ctx = browser.new_context(viewport={"width": 390, "height": 844})
    owner_ctx.route("**/api/**", handle)
    owner = owner_ctx.new_page()

    # 建房後手機存下房主金鑰，但最近房間不出現房主頁面按鈕
    owner.goto(f"{BASE_URL}/new?step=trip", wait_until="networkidle")
    owner.get_by_label("房間名稱").fill("花蓮三天兩夜")
    for name in ("阿義", "小華", "小美"):
        owner.get_by_label("新增名字").fill(name)
        owner.get_by_label("新增名字").press("Enter")
    owner.get_by_role("button", name="儲存").click()
    owner.wait_for_url("**/new?step=share&code=TRPAAA")
    owner.goto(BASE_URL, wait_until="networkidle")
    owner.get_by_role("textbox").first.focus()
    expect(owner.get_by_text("TRPAAA")).to_be_visible()
    expect(owner.get_by_text("房主頁面")).to_have_count(0)

    # 還沒花費時，從「⋯ → 結算」進結算頁先記一筆公費
    owner.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
    owner.get_by_role("radio", name="阿義").click()
    expect(owner.get_by_text("沒有花費")).to_be_visible()
    owner.get_by_role("button", name="更多").click()
    owner.get_by_role("menuitem", name="結算").click()
    expect(owner.get_by_role("heading", name="結算")).to_be_visible()
    expect(owner.get_by_text("沒有付款紀錄")).to_be_visible()

    # 房主代記公費（小美 → 阿義 500），回花費頁無花費也要顯示結算
    owner.get_by_role("button", name="新增").click()
    owner_dialog = owner.get_by_role("dialog")
    owner_dialog.get_by_label("金額").fill("500")
    owner_dialog.get_by_role("button", name="付款人 阿義").click()
    assert_aligned(owner)
    owner_dialog.get_by_role("radio", name="小美").click()
    owner_dialog.get_by_role("button", name="收款人 小華").click()
    assert_aligned(owner)
    owner_dialog.get_by_role("radio", name="阿義").click()
    owner_dialog.get_by_role("button", name="儲存").click()
    expect(owner_dialog).to_have_count(0)
    expect(owner.get_by_label("結算").locator(".ticket-row")).to_contain_text("阿義→小美")
    owner.get_by_role("button", name="上一頁").click()
    expect(owner.get_by_text("沒有花費")).to_be_visible()
    expect(owner.get_by_role("button", name="結算")).to_be_visible()
    owner.wait_for_timeout(1900)
    maybe_shot(owner, "trip-prepaid-no-items.png")

    # 房主填自己的帳號，並代填小華的 20 碼長帳號
    owner.get_by_role("button", name="結算").click()
    def open_account(page):
        page.get_by_role("button", name="更多").click()
        page.get_by_role("menuitem", name="收款帳號").click()

    open_account(owner)
    expect(owner_dialog.get_by_text("未儲存")).to_have_count(0)
    owner_dialog.get_by_label("銀行代碼").fill("812")
    owner_dialog.get_by_label("帳號", exact=True).fill("0123456789")
    owner_dialog.get_by_role("button", name="儲存").click()
    expect(owner_dialog).to_have_count(0)
    open_account(owner)
    expect(owner_dialog.get_by_label("帳號", exact=True)).to_have_value("0123456789")
    expect(owner_dialog.get_by_text("未儲存")).to_have_count(0)
    owner_dialog.get_by_role("button", name="收款人 阿義").click()
    assert_aligned(owner)
    owner_dialog.get_by_role("radio", name="小華").click()
    # 換人之後是他自己的帳號，不會帶入房主的
    expect(owner_dialog.get_by_label("帳號", exact=True)).to_have_value("")
    expect(owner_dialog.get_by_text("未儲存")).to_have_count(0)
    owner_dialog.get_by_label("銀行代碼").fill("013")
    # 填到一半按返回鍵只關視窗，不離開結算頁
    owner.go_back()
    expect(owner_dialog).to_have_count(0)
    expect(owner.get_by_role("heading", name="結算")).to_be_visible()
    open_account(owner)
    owner_dialog.get_by_role("button", name="收款人 阿義").click()
    owner_dialog.get_by_role("radio", name="小華").click()
    owner_dialog.get_by_label("銀行代碼").fill("013")
    owner_dialog.get_by_label("帳號", exact=True).fill("00001111222233334444")
    owner.wait_for_timeout(1900)
    maybe_shot(owner, "trip-owner-accounts.png")
    owner_dialog.get_by_role("button", name="儲存").click()
    expect(owner_dialog).to_have_count(0)
    assert state["member_payments"]["m-1"] == {"bankCode": "013", "account": "00001111222233334444"}
    # 代填別人的不會記進房主自己手機的常用帳號
    saved = owner.evaluate("JSON.parse(localStorage.getItem('signal:payments') || '[]')")
    assert saved == [{"bankCode": "812", "account": "0123456789"}], saved

    # 新增一筆花費（阿義先付 3000 三人平分）：扣掉小美先付 500，只剩 500
    state["items"].append({
        "id": "i-1",
        "name": "民宿",
        "price": 3000,
        "payerId": "m-0",
        "editorId": "m-0",
        "revision": 1,
        "splitMode": "equal",
        "weights": {"m-0": 1, "m-1": 1, "m-2": 1},
    })

    # 朋友（小美，360px 寬）看結算車票：自己要付的車票裡直接顯示收款帳號和「付款」按鈕
    friend_ctx = browser.new_context(viewport={"width": 360, "height": 740})
    friend_ctx.route("**/api/**", handle)
    friend = friend_ctx.new_page()
    friend.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
    friend.evaluate(
        "localStorage.setItem('signal:payments', JSON.stringify([{bankCode:'822',account:'9988776655'}]))"
    )
    friend.get_by_role("radio", name="小美").click()
    friend.get_by_role("button", name="結算").click()
    my_ticket = friend.get_by_label("結算").locator(".ticket-row").first
    expect(my_ticket).to_contain_text("小美→阿義")
    expect(my_ticket).to_contain_text("500")
    expect(my_ticket.get_by_role("button", name="複製銀行代碼")).to_contain_text("812")
    expect(my_ticket.get_by_role("button", name="複製帳號")).to_contain_text("0123456789")
    # 複製按鈕維持標準高度 48px
    assert abs(my_ticket.get_by_role("button", name="複製帳號").bounding_box()["height"] - 48) <= 1
    assert_aligned(friend)
    assert_no_hscroll(friend, "小美結算頁")
    maybe_shot(friend, "trip-settle-account-in-ticket.png")

    # 房主（360x740 觸控）點「收款人」時，用過的帳號不能蓋住它，也不能誤選；
    # 連按兩下不能誤選或刪掉用過的帳號；Escape 先關清單再關視窗
    for saved_list in (
        [{"bankCode": "822", "account": "9988776655"}],
        [
            {"bankCode": "822", "account": "9988776655"},
            {"bankCode": "013", "account": "11112222"},
        ],
        [
            {"bankCode": "822", "account": "9988776655"},
            {"bankCode": "013", "account": "11112222"},
            {"bankCode": "700", "account": "33334444"},
        ],
    ):
        for is_touch in (False, True):
            touch_ctx = browser.new_context(viewport={"width": 360, "height": 740}, has_touch=is_touch)
            touch_ctx.route("**/api/**", handle)
            touch = touch_ctx.new_page()
            touch.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
            touch.evaluate("localStorage.setItem('signal:owner-key:TRPAAA', 'owner')")
            touch.evaluate(
                "(list) => localStorage.setItem('signal:payments', JSON.stringify(list))",
                saved_list,
            )
            touch.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
            touch.get_by_role("radio", name="阿義").click()
            touch.get_by_role("button", name="結算").click()
            open_account(touch)
            t_dialog = touch.get_by_role("dialog")
            t_bank = t_dialog.get_by_label("銀行代碼")
            t_account = t_dialog.get_by_label("帳號", exact=True)
            t_history = t_dialog.get_by_role("list", name="用過的帳號")
            assert_account_double_tap_safe(
                touch,
                t_bank,
                t_account,
                t_history,
                saved_list,
                f"旅行{len(saved_list)}筆({'touch' if is_touch else 'mouse'})",
                touch=is_touch,
            )
            if is_touch:
                # 剛展開後立刻用鍵盤 Enter 選取不能被擋
                t_account.tap()
                expect(t_history).to_be_visible()
                touch.keyboard.press("Tab")
                touch.keyboard.press("Enter")
                expect(t_account).to_have_value("9988776655")
                expect(t_history).to_have_count(0)
                t_bank.fill("700")
                t_account.fill("55556666")
                t_account.tap()
                expect(t_history).to_be_visible()
                picker = t_dialog.get_by_role("button", name="收款人 阿義")
                picker_box = picker.bounding_box()
                history_box = t_history.bounding_box()
                overlaps = not (
                    history_box["y"] >= picker_box["y"] + picker_box["height"]
                    or history_box["y"] + history_box["height"] <= picker_box["y"]
                    or history_box["x"] >= picker_box["x"] + picker_box["width"]
                    or history_box["x"] + history_box["width"] <= picker_box["x"]
                )
                assert not overlaps, f"用過的帳號蓋住收款人（{len(saved_list)} 筆）：{history_box} {picker_box}"
                touch.touchscreen.tap(picker_box["x"] + 20, picker_box["y"] + picker_box["height"] / 2)
                expect(t_dialog.get_by_role("radio", name="小華")).to_be_visible()
                expect(t_bank).to_have_value("700")
                expect(t_account).to_have_value("55556666")
                # 打開清單時按 Escape 只關清單，再按一次才關視窗
                t_account.tap()
                expect(t_history).to_be_visible()
                touch.keyboard.press("Escape")
                expect(t_history).to_have_count(0)
                expect(t_dialog).to_be_visible()
                expect(t_account).to_have_value("55556666")
                touch.keyboard.press("Escape")
                expect(t_dialog).to_have_count(0)
            touch_ctx.close()

    # 小美按「收款帳號」會自動帶入上次用過的 822 / 9988776655，並標示「未儲存」
    friend.get_by_role("button", name="更多").click()
    maybe_shot(friend, "trip-settle-menu.png")
    friend.get_by_role("menuitem", name="收款帳號").click()
    account_dialog = friend.get_by_role("dialog")
    expect(account_dialog.get_by_role("button", name="收款人")).to_have_count(0)
    expect(account_dialog.get_by_label("銀行代碼")).to_have_value("822")
    expect(account_dialog.get_by_label("帳號", exact=True)).to_have_value("9988776655")
    unsaved = account_dialog.get_by_text("未儲存", exact=True)
    expect(unsaved).to_be_visible()
    # 等滑入動畫結束再同一次量座標，避免兩次量之間視窗還在移動
    friend.evaluate("""() => Promise.all(
      document.getAnimations({ subtree: true })
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {}))
    )""")
    boxes = friend.evaluate("""() => {
      const dialog = document.querySelector('[role="dialog"]');
      const title = dialog.querySelector('h3');
      const aside = [...dialog.querySelectorAll('span')].find((el) => el.textContent === '未儲存');
      const pick = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
      return { dialog: pick(dialog), title: pick(title), unsaved: pick(aside) };
    }""")
    title_box, unsaved_box, dialog_box = boxes["title"], boxes["unsaved"], boxes["dialog"]
    assert unsaved_box["x"] > title_box["x"] + title_box["width"], (title_box, unsaved_box)
    assert abs((dialog_box["x"] + dialog_box["width"]) - (unsaved_box["x"] + unsaved_box["width"]) - 20) <= 2, (
        dialog_box, unsaved_box
    )
    assert abs((title_box["y"] + title_box["height"] / 2) - (unsaved_box["y"] + unsaved_box["height"] / 2)) <= 3, (
        title_box, unsaved_box
    )
    maybe_shot(friend, "trip-account-modal.png")
    # 改動後就不再是自動帶入的內容，「未儲存」要消失
    account_dialog.get_by_label("帳號", exact=True).fill("9988776654")
    expect(unsaved).to_have_count(0)
    account_dialog.get_by_label("帳號", exact=True).fill("9988776655")
    expect(unsaved).to_be_visible()
    # 小美還沒存，房主先代填了，小美存的不能蓋掉，畫面換成房主填的
    state["member_payments"]["m-2"] = {"bankCode": "013", "account": "99999999"}
    account_dialog.get_by_role("button", name="儲存").click()
    expect(account_dialog.get_by_text("內容已變更，請重新確認")).to_be_visible()
    expect(account_dialog.get_by_label("帳號", exact=True)).to_have_value("99999999")
    expect(unsaved).to_have_count(0)
    # 儲存已寫入伺服器但回應中斷，再按一次儲存應當成已儲存
    dropped = {"save": True, "clear": True}

    def drop_after_save(route):
        if route.request.method == "PUT" and route.request.url.endswith("/account"):
            body = json.loads(route.request.post_data)
            if body["payment"] is not None and dropped["save"]:
                dropped["save"] = False
                state["member_payments"]["m-2"] = body["payment"]
                route.abort()
                return
            if body["payment"] is None and dropped["clear"]:
                dropped["clear"] = False
                state["member_payments"]["m-2"] = None
                route.abort()
                return
        route.fallback()

    friend_ctx.route("**/api/**", drop_after_save)
    account_dialog.get_by_label("銀行代碼").fill("822")
    account_dialog.get_by_label("帳號", exact=True).fill("9988776655")
    account_dialog.get_by_role("button", name="儲存").click()
    expect(account_dialog.get_by_text("連不上網路")).to_be_visible()
    account_dialog.get_by_role("button", name="儲存").click()
    expect(friend.get_by_text("已儲存")).to_be_visible()
    expect(account_dialog).to_have_count(0)
    assert state["member_payments"]["m-2"] == {"bankCode": "822", "account": "9988776655"}
    # 清除成功但回應中斷，再按一次清除應當成已清除
    friend.wait_for_timeout(1900)
    open_account(friend)
    account_dialog.get_by_role("button", name="清除").click()
    expect(account_dialog.get_by_text("連不上網路")).to_be_visible()
    account_dialog.get_by_role("button", name="清除").click()
    expect(friend.get_by_text("已清除")).to_be_visible()
    expect(account_dialog).to_have_count(0)
    assert state["member_payments"]["m-2"] is None
    friend_ctx.unroute("**/api/**", drop_after_save)
    # 房主換收款人時，照換過去的那個人判斷要不要標「未儲存」
    saved_owner_payment = state["member_payments"]["m-0"]
    state["member_payments"]["m-0"] = None
    owner.reload(wait_until="networkidle")
    open_account(owner)
    expect(owner_dialog.get_by_text("未儲存", exact=True)).to_be_visible()
    owner_dialog.get_by_role("button", name="收款人 阿義").click()
    owner_dialog.get_by_role("radio", name="小華").click()
    expect(owner_dialog.get_by_text("未儲存")).to_have_count(0)
    owner_dialog.get_by_role("button", name="收款人 小華").click()
    owner_dialog.get_by_role("radio", name="阿義").click()
    expect(owner_dialog.get_by_text("未儲存", exact=True)).to_be_visible()
    owner_dialog.get_by_role("button", name="取消").click()
    state["member_payments"]["m-0"] = saved_owner_payment
    # 還原小美帳號，供後續關閉房間後檢查
    state["member_payments"]["m-2"] = {"bankCode": "822", "account": "9988776655"}

    # 小美從車票按「付款」，帶入剩餘 500，改填 700 後變多付
    my_ticket.get_by_role("button", name="付款").click()
    f_dialog = friend.get_by_role("dialog")
    expect(f_dialog.get_by_label("金額")).to_have_value("500")
    assert_no_hscroll(friend, "付款視窗")
    friend.wait_for_timeout(1900)
    maybe_shot(friend, "trip-payment-modal.png")
    f_dialog.get_by_label("金額").fill("700")
    f_dialog.get_by_role("button", name="儲存").click()
    expect(f_dialog).to_have_count(0)
    # 三人互相抵銷後：阿義還該收 800、小華欠 1,000、小美反轉成多付 200，所以小華→小美 200 排第一
    expect(friend.get_by_label("結算").locator(".ticket-row").first).to_contain_text("小華→小美")
    expect(friend.get_by_label("結算").locator(".ticket-row").first).to_contain_text("200")
    expect(friend.get_by_label("結算").locator(".ticket-row").last).to_contain_text("小華→阿義")
    expect(friend.get_by_label("結算").locator(".ticket-row").last).to_contain_text("800")
    assert_no_hscroll(friend, "多付反轉結算頁")
    maybe_shot(friend, "trip-payment-reversed.png")

    # 兩個人同時改同一筆：阿義（收款人）先改 500 → 600，小美後改 900 被擋並換成 600
    owner.reload(wait_until="networkidle")
    owner.locator('[data-list][aria-label="付款紀錄"]').get_by_role("button").first.click()
    friend.locator('[data-list][aria-label="付款紀錄"]').get_by_role("button").first.click()
    owner_dialog.get_by_label("金額").fill("600")
    owner_dialog.get_by_role("button", name="儲存").click()
    expect(owner_dialog).to_have_count(0)
    f_dialog.get_by_label("金額").fill("900")
    f_dialog.get_by_role("button", name="儲存").click()
    expect(f_dialog.get_by_text("內容已變更，請重新確認")).to_be_visible()
    expect(f_dialog.get_by_label("金額")).to_have_value("600")

    # 刪除付款確認：按鈕不疊到原本按鈕，取消後保留，確認後刪除
    click_to_confirm(friend, f_dialog.get_by_role("button", name="刪除"))
    expect(friend.get_by_role("dialog", name="刪除付款確認")).to_be_visible()
    maybe_shot(friend, "trip-payment-delete.png")
    f_dialog.get_by_role("button", name="取消").click()
    expect(f_dialog.get_by_label("金額")).to_have_value("600")
    f_dialog.get_by_role("button", name="刪除").click()
    f_dialog.get_by_role("button", name="刪除").click()
    expect(f_dialog).to_have_count(0)

    # 收款人被房主換掉時，原本的收款人拿舊內容來存，要看到最新的，不是沒有權限
    friend.get_by_role("button", name="付款", exact=True).click()
    f_dialog.get_by_label("金額").fill("300")
    f_dialog.get_by_role("button", name="儲存").click()
    expect(f_dialog).to_have_count(0)
    friend.locator('[data-list][aria-label="付款紀錄"]').get_by_role("button").last.click()
    state["payments"][-1].update(fromMemberId="m-1", toMemberId="m-0", amount=350, revision=2)
    f_dialog.get_by_label("金額").fill("400")
    f_dialog.get_by_role("button", name="儲存").click()
    expect(f_dialog.get_by_text("內容已變更，請重新確認")).to_be_visible()
    expect(f_dialog.get_by_label("金額")).to_have_value("350")
    f_dialog.get_by_role("button", name="關閉").click() if f_dialog.get_by_role(
        "button", name="關閉"
    ).count() else friend.keyboard.press("Escape")
    expect(f_dialog).to_have_count(0)
    state["payments"].pop()
    friend.reload(wait_until="networkidle")

    # 儲存中按返回鍵，視窗要留著，失敗才有地方說
    friend.get_by_role("button", name="新增").click()
    f_dialog.get_by_label("金額").fill("50")
    waiting = []
    friend_ctx.route("**/payments", lambda route: waiting.append(route))
    f_dialog.get_by_role("button", name="儲存").click()
    expect(f_dialog.get_by_role("button", name="儲存中")).to_be_visible()
    friend.go_back()
    expect(f_dialog.get_by_role("button", name="儲存中")).to_be_visible()
    waiting[0].abort()
    expect(f_dialog.get_by_text("連線中斷，付款可能已儲存，請先確認清單")).to_be_visible()
    friend_ctx.unroute("**/payments")

    # 視窗開著時重新整理，之後按一次上一頁就回花費
    friend.reload(wait_until="networkidle")
    expect(f_dialog).to_have_count(0)
    expect(friend.get_by_role("heading", name="結算")).to_be_visible()
    friend.wait_for_timeout(300)
    friend.get_by_role("button", name="上一頁").click()
    expect(friend.get_by_role("heading", name="花蓮三天兩夜")).to_be_visible()
    friend.get_by_role("button", name="結算").click()

    # 沒填帳號的收款人：清掉阿義的帳號後，小美車票只看到金額和「付款」按鈕
    state["member_payments"]["m-0"] = None
    friend.reload(wait_until="networkidle")
    my_ticket = friend.get_by_label("結算").locator(".ticket-row").first
    expect(my_ticket.get_by_role("button", name="複製帳號")).to_have_count(0)
    expect(my_ticket.get_by_role("button", name="付款")).to_be_visible()

    # 阿義的帳號有 20 碼，360px 也不會有橫向捲軸
    state["member_payments"]["m-0"] = {"bankCode": "013", "account": "00001111222233334444"}
    friend.reload(wait_until="networkidle")
    expect(friend.get_by_role("button", name="複製帳號")).to_contain_text("00001111222233334444")
    assert_no_hscroll(friend, "20碼長帳號結算頁")

    # 名字長到換行時，車票的缺口還在虛線的位置
    off = """() => [...document.querySelectorAll('.ticket-row--split')].map((row) => {
        const line = row.querySelector('.border-dashed').getBoundingClientRect().top;
        return Math.abs(parseFloat(getComputedStyle(row).getPropertyValue('--notch-y'))
            - (line - row.getBoundingClientRect().top));
    })"""
    assert friend.evaluate(off) and max(friend.evaluate(off)) < 1, friend.evaluate(off)
    friend.evaluate("""() => {
        const name = document.querySelector('.ticket-row--split [data-col="name"]');
        name.style.minHeight = '90px';
    }""")
    friend.wait_for_timeout(200)
    assert max(friend.evaluate(off)) < 1, friend.evaluate(off)

    # 管理員關閉房間後，只能複製帳號，不能再付款或新增；「⋯」的收款帳號只能看和複製
    state["status"] = "closed"
    friend.reload(wait_until="networkidle")
    expect(friend.get_by_text("房間已關閉")).to_be_visible()
    expect(friend.get_by_role("button", name="付款")).to_have_count(0)
    expect(friend.get_by_role("button", name="新增")).to_have_count(0)
    expect(friend.get_by_role("button", name="複製帳號")).to_be_visible()
    open_account(friend)
    closed_dialog = friend.get_by_role("dialog")
    expect(closed_dialog.get_by_role("button", name="複製銀行代碼")).to_contain_text("822")
    expect(closed_dialog.get_by_role("button", name="複製帳號")).to_contain_text("9988776655")
    expect(closed_dialog.locator("input")).to_have_count(0)
    expect(closed_dialog.get_by_role("button", name="儲存")).to_have_count(0)
    expect(closed_dialog.get_by_role("button", name="清除")).to_have_count(0)
    expect(closed_dialog.get_by_role("button", name="收款人")).to_have_count(0)
    maybe_shot(friend, "trip-closed-account.png")
    closed_dialog.get_by_role("button", name="關閉").click()
    # 本人沒填時也留著「⋯ → 收款帳號」，顯示未填
    state["member_payments"]["m-2"] = None
    friend.reload(wait_until="networkidle")
    open_account(friend)
    expect(closed_dialog.get_by_text("未填")).to_be_visible()
    expect(closed_dialog.get_by_text("未儲存")).to_have_count(0)
    expect(closed_dialog.locator("input")).to_have_count(0)
    closed_dialog.get_by_role("button", name="關閉").click()
    # 房主在關閉後可以換人看帳號和複製
    owner.reload(wait_until="networkidle")
    expect(owner.get_by_text("房間已關閉")).to_be_visible()
    open_account(owner)
    expect(owner_dialog.get_by_role("button", name="複製帳號")).to_contain_text("00001111222233334444")
    owner_dialog.get_by_role("button", name="收款人 阿義").click()
    owner_dialog.get_by_role("radio", name="小美").click()
    expect(owner_dialog.get_by_text("未填")).to_be_visible()
    expect(owner_dialog.locator("input")).to_have_count(0)
    expect(owner_dialog.get_by_role("button", name="儲存")).to_have_count(0)
    owner_dialog.get_by_role("button", name="關閉").click()

    friend_ctx.close()
    owner_ctx.close()
    print("PASS: trip payments flow")


def run_trip_members_flow(browser) -> None:
    """旅行途中加人、改名、停用、重新啟用，以及花費視窗開著時有人加進名單。"""
    state, handle = make_trip_api()
    state["items"].append({
        "id": "i-seed", "name": "民宿", "price": 1500, "payerId": "m-0", "editorId": "m-0",
        "revision": 1, "splitMode": "equal", "weights": {"m-0": 1, "m-1": 1, "m-2": 1},
    })
    context = browser.new_context(viewport={"width": 360, "height": 780})
    context.route("**/api/**", handle)
    page = context.new_page()

    page.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
    page.get_by_role("radio", name="阿義").click()
    expect(page.get_by_role("heading", name="花蓮三天兩夜")).to_be_visible()

    # 從「⋯」選單進入名單頁
    page.get_by_role("button", name="更多").click()
    expect(page.get_by_role("menuitem", name="複製連結")).to_be_visible()
    expect(page.get_by_role("menuitem", name="名單")).to_be_visible()
    maybe_shot(page, "trip-menu.png")
    page.get_by_role("menuitem", name="名單").click()
    expect(page.get_by_role("heading", name="名單")).to_be_visible()
    assert_aligned(page)
    assert_no_hscroll(page, "名單和停用的人")

    # 加人：撞名、超過 12 字會擋下，正常加人排在啟用中最後
    add_input = page.get_by_label("新增名字")
    add_input.fill("阿義")
    page.get_by_role("button", name="新增").click()
    expect(page.get_by_text("換一個名字")).to_be_visible()
    add_input.fill("一二三四五六七八九十一二三")
    page.get_by_role("button", name="新增").click()
    expect(page.get_by_text("最多 12 字")).to_be_visible()
    add_input.fill("小新")
    add_input.press("Enter")
    expect(page.get_by_text("已新增")).to_be_visible()
    expect(page.get_by_text("小新", exact=True)).to_be_visible()
    assert_aligned(page)

    # 改名：撞名顯示「換一個名字」不存；合法名字按 Escape 也不送出；後端撞名退回原名；改成「阿華」套用
    page.wait_for_timeout(2000)
    page.get_by_role("button", name="編輯 小華").click()
    rename_input = page.get_by_label("小華 的名字")
    rename_input.fill("小新")
    expect(page.get_by_text("換一個名字")).to_be_visible()
    maybe_shot(page, "trip-members-rename.png")
    rename_input.press("Escape")
    expect(page.get_by_role("button", name="編輯 小華")).to_be_visible()
    before_esc = len(state["requests"])
    page.get_by_role("button", name="編輯 小華").click()
    page.get_by_label("小華 的名字").fill("合法取消")
    page.get_by_label("小華 的名字").press("Escape")
    page.wait_for_timeout(200)
    expect(page.get_by_role("button", name="編輯 小華")).to_be_visible()
    assert len(state["requests"]) == before_esc, "合法改名按 Escape 不該送出 PATCH"
    # 模擬另一支手機先改名撞名，PATCH 回 409 duplicate_name 後顯示原因並退回原名
    # 不寫進 state["members"]，避免 5 秒輪詢提前把撞名帶回前端擋掉 PATCH
    conflict_calls = []

    def reject_duplicate(route):
        if route.request.method == "PATCH":
            conflict_calls.append(json.loads(route.request.post_data or "{}"))
            route.fulfill(status=409, json={"error": "duplicate_name"})
            return
        route.fallback()

    page.route("**/api/rooms/TRPAAA/members/m-1", reject_duplicate)
    page.get_by_role("button", name="編輯 小華").click()
    page.get_by_label("小華 的名字").fill("小撞")
    page.get_by_label("小華 的名字").press("Enter")
    expect(page.get_by_text("換一個名字")).to_be_visible()
    expect(page.get_by_role("button", name="編輯 小華")).to_be_visible()
    assert conflict_calls == [{"name": "小撞"}], conflict_calls
    page.unroute("**/api/rooms/TRPAAA/members/m-1", reject_duplicate)
    page.reload(wait_until="networkidle")
    page.get_by_role("button", name="編輯 小華").click()
    page.get_by_label("小華 的名字").fill("阿華")
    page.get_by_label("小華 的名字").press("Enter")
    expect(page.get_by_role("button", name="編輯 阿華")).to_be_visible()
    page.reload(wait_until="networkidle")
    expect(page.get_by_role("heading", name="名單")).to_be_visible()
    expect(page.get_by_role("button", name="編輯 阿華")).to_be_visible()

    def toggle(action, name):
        """平常只有鉛筆，點了才看得到停用。"""
        page.get_by_role("button", name=f"編輯 {name}").click()
        page.get_by_role("button", name=f"{action} {name}").click()

    # 停用直接切換不跳確認，排在最後並標「已停用」
    expect(page.get_by_role("button", name="停用")).to_have_count(0)
    toggle("停用", "阿華")
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(page.get_by_text("已停用")).to_be_visible()
    rows = page.get_by_role("region", name="名單").locator("[data-col=name]")
    expect(rows.nth(0)).to_have_text("阿義")
    expect(rows.nth(1)).to_have_text("小美")
    expect(rows.nth(2)).to_have_text("小新")
    expect(rows.nth(3)).to_have_text("阿華")
    assert_aligned(page)
    assert_no_hscroll(page, "名單和停用的人")
    maybe_shot(page, "trip-members-list.png")

    # 前一次還沒存完又改，最後仍停在點完的狀態（且再重新啟用）
    state["delayPatchMs"] = 250
    for action in ("停用", "啟用", "停用"):
        toggle(action, "小新")
    page.wait_for_timeout(1200)
    assert next(m for m in state["members"] if m["name"] == "小新")["isActive"] is False
    expect(page.get_by_text("已停用")).to_have_count(2)
    toggle("啟用", "小新")
    page.wait_for_timeout(500)
    expect(page.get_by_text("已停用")).to_have_count(1)
    state["delayPatchMs"] = 0

    # 名字改到一半按停用，兩件都會存
    page.get_by_role("button", name="編輯 小美").click()
    maybe_shot(page, "trip-members-edit.png")
    page.get_by_label("小美 的名字").fill("美美")
    page.get_by_role("button", name="停用 小美").click()
    expect(page.get_by_role("button", name="編輯 美美")).to_be_visible()
    page.wait_for_timeout(600)
    member = next(m for m in state["members"] if m["id"] == "m-2")
    assert (member["name"], member["isActive"]) == ("美美", False), member
    toggle("啟用", "美美")
    page.get_by_role("button", name="編輯 美美").click()
    page.get_by_label("美美 的名字").fill("小美")
    page.get_by_label("美美 的名字").press("Enter")
    expect(page.get_by_role("button", name="編輯 小美")).to_be_visible()
    page.wait_for_timeout(600)

    # 自己被停用、全部停用都允許
    toggle("停用", "阿義")
    toggle("停用", "小美")
    toggle("停用", "小新")
    expect(page.get_by_text("已停用")).to_have_count(4)

    # 回到花費頁：自己被停用不另外提醒，新增花費付款人預設仍是自己，分攤預設 0 人
    page.get_by_role("button", name="上一頁").click()
    expect(page.get_by_role("heading", name="花蓮三天兩夜")).to_be_visible()
    page.get_by_role("button", name="新增花費").click()
    dialog = page.get_by_role("dialog")
    expect(dialog.get_by_role("button", name="付款人 阿義")).to_be_visible()
    expect(dialog.get_by_role("button", name="分攤 平分 0 人")).to_be_visible()
    dialog.get_by_label("花費名稱").fill("停車費")
    dialog.get_by_label("價格").fill("100")
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog.get_by_text("至少要有一個人")).to_be_visible()
    dialog.get_by_role("checkbox", name="分攤 阿義").click()
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog).to_have_count(0)

    # 啟用阿義、小美、小新，留阿華停用
    for target in ("m-0", "m-2", "m-3"):
        next(m for m in state["members"] if m["id"] == target)["isActive"] = True
    page.reload(wait_until="networkidle")

    # 結算頁：阿華排最後標「已停用」，歷史花費與負擔都留著
    page.get_by_role("button", name="結算").click()
    expect(page.get_by_role("heading", name="結算")).to_be_visible()
    settle_rows = page.get_by_role("region", name="名單").locator("[data-col=name]")
    expect(settle_rows.last).to_have_text("阿華")
    expect(page.get_by_role("region", name="名單")).to_contain_text("已停用")
    assert_aligned(page)
    assert_no_hscroll(page, "名單和停用的人")
    maybe_shot(page, "trip-settle-disabled.png")

    # 選身分頁：阿華排最後標「已停用」
    page.get_by_role("button", name="上一頁").click()
    page.get_by_role("button", name="上一頁").click()
    picker = page.get_by_role("radiogroup", name="選擇身分")
    expect(picker.locator("[data-col=name]").last).to_have_text("阿華")
    expect(picker).to_contain_text("已停用")
    assert_aligned(page)
    assert_no_hscroll(page, "名單和停用的人")
    maybe_shot(page, "trip-pick-disabled.png")
    page.get_by_role("radio", name="阿義").click()

    # 新增花費：預設不勾阿華，付款人和分攤都把阿華排最後標「已停用」；視窗開著時有人加「小周」，儲存補 0 不另外提示
    page.get_by_role("button", name="新增花費").click()
    dialog.get_by_label("花費名稱").fill("午餐")
    dialog.get_by_label("價格").fill("600")
    expect(dialog.get_by_role("button", name="分攤 平分 3 人")).to_be_visible()
    dialog.get_by_role("button", name="付款人 阿義").click()
    expect(dialog.get_by_role("radiogroup", name="付款人").locator("[data-col=name]").last).to_have_text("阿華")
    assert_aligned(page)
    maybe_shot(page, "trip-payer-disabled.png")
    dialog.get_by_role("button", name="付款人 阿義").click()
    dialog.get_by_role("button", name="分攤 平分 3 人").click()
    split_list = dialog.get_by_role("region", name="分攤")
    expect(split_list.locator("[data-col=name]").last).to_have_text("阿華")
    expect(dialog.get_by_role("checkbox", name="分攤 阿華")).not_to_be_checked()
    assert_aligned(page)
    maybe_shot(page, "trip-split-disabled.png")
    # 手動勾阿華，模擬另一支手機同時加進「小周」
    dialog.get_by_role("checkbox", name="分攤 阿華").click()
    state["members"].append({"id": "m-4", "name": "小周", "isActive": True})
    for item in state["items"]:
        item["weights"]["m-4"] = 0
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog).to_have_count(0)
    assert state["items"][-1]["weights"]["m-1"] == 1, state["items"][-1]
    assert state["items"][-1]["weights"]["m-4"] == 0, state["items"][-1]

    # 編輯花費衝突後重新載入，要帶出最新的名單（包含小周）
    page.get_by_role("button", name="午餐").click()
    state["members"].append({"id": "m-5", "name": "小吳", "isActive": True})
    for item in state["items"]:
        item["weights"]["m-5"] = 0
    state["items"][-1].update(price=700, revision=2)
    dialog.get_by_label("價格").fill("999")
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog.get_by_text("內容已變更，請重新確認")).to_be_visible()
    dialog.get_by_role("button", name="分攤 平分 4 人").click()
    expect(dialog.get_by_role("checkbox", name="分攤 小吳")).to_be_visible()
    expect(dialog.get_by_role("checkbox", name="分攤 小吳")).not_to_be_checked()
    page.keyboard.press("Escape")

    def open_members():
        page.get_by_role("button", name="更多").click()
        page.get_by_role("menuitem", name="名單").click()
        expect(page.get_by_role("heading", name="名單")).to_be_visible()

    def release_held():
        routes, state["held"] = state["held"], None
        for held_route in routes:
            handle(held_route)

    xiaomei = next(m for m in state["members"] if m["id"] == "m-2")

    # 打開改名但沒改字，別人剛改的名字不能被蓋回去
    open_members()
    page.get_by_role("button", name="編輯 小美").click()
    xiaomei["name"] = "大美"
    expect(page.get_by_label("大美 的名字")).to_be_visible(timeout=8000)
    before_leave = len(state["requests"])
    page.get_by_role("heading", name="名單").click()
    expect(page.get_by_role("button", name="編輯 大美")).to_be_visible()
    assert len(state["requests"]) == before_leave, "沒改字不該送出改名"

    # 打到一半按手機返回鍵，改的名字會存起來
    page.get_by_role("button", name="編輯 大美").click()
    page.get_by_label("大美 的名字").fill("小美")
    page.go_back()
    expect(page.get_by_role("heading", name="花蓮三天兩夜")).to_be_visible()
    expect(page.get_by_text("已儲存")).to_be_visible()
    assert xiaomei["name"] == "小美", xiaomei

    # 網路很慢時連改兩次，一次只送一個。這時新增的花費馬上看得到
    open_members()
    state["held"] = []
    for old, new in (("小美", "小花"), ("小花", "花花")):
        page.get_by_role("button", name=f"編輯 {old}").click()
        page.get_by_label(f"{old} 的名字").fill(new)
        page.get_by_label(f"{old} 的名字").press("Enter")
    expect(page.get_by_role("button", name="編輯 花花")).to_be_visible()
    page.go_back()
    page.get_by_role("button", name="新增花費").click()
    dialog.get_by_label("花費名稱").fill("船票")
    dialog.get_by_label("價格").fill("300")
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog).to_have_count(0)
    expect(page.get_by_role("button", name="船票")).to_be_visible()
    assert len(state["held"]) == 1, "前一次改名還沒存完，不該再送一次"
    release_held()
    open_members()
    page.wait_for_timeout(600)
    expect(page.get_by_role("button", name="編輯 花花")).to_be_visible()
    assert xiaomei["name"] == "花花", xiaomei

    # 加人還在存就離開，存不進去也看得到原因
    state["held"] = []
    page.get_by_label("新增名字").fill("小撞")
    page.get_by_role("button", name="新增").click()
    page.go_back()
    expect(page.get_by_role("heading", name="花蓮三天兩夜")).to_be_visible()
    state["members"].append({"id": "m-6", "name": "小撞", "isActive": True})
    release_held()
    expect(page.get_by_text("換一個名字")).to_be_visible()

    # 改名失敗（撞名），還在存時只按「停用」：改名退回原名，停用照樣存進去
    page.wait_for_timeout(2000)
    open_members()
    before_split_1 = len(state["requests"])
    state["held"] = []
    page.get_by_role("button", name="編輯 小新").click()
    page.get_by_label("小新 的名字").fill("小搶")
    page.get_by_label("小新 的名字").press("Enter")
    page.get_by_role("button", name="編輯 小搶").click()
    page.get_by_role("button", name="停用 小搶").click()
    assert len(state["held"]) == 2, f"名字和停用應該分開送，實際扣住 {len(state['held'])} 筆"
    state["members"].append({"id": "m-7", "name": "小搶", "isActive": True})
    release_held()
    page.wait_for_timeout(800)
    patch_bodies_1 = [req[2] for req in state["requests"][before_split_1:] if req[0] == "PATCH"]
    assert patch_bodies_1 == [{"name": "小搶"}, {"isActive": False}], patch_bodies_1
    xiaoxin = next(m for m in state["members"] if m["id"] == "m-3")
    assert (xiaoxin["name"], xiaoxin["isActive"]) == ("小新", False), xiaoxin
    expect(page.get_by_role("button", name="編輯 小新")).to_be_visible()
    expect(page.get_by_text("換一個名字")).to_be_visible()
    expect(page.get_by_role("region", name="名單").locator("span[data-col=name]").last).to_have_text("小新")
    expect(page.get_by_role("region", name="名單").get_by_text("已停用")).to_have_count(2)

    # 反過來：停用（啟用）失敗，還在存時只改名：狀態退回已停用，改名照樣存進去
    page.wait_for_timeout(2000)
    before_split_2 = len(state["requests"])
    state["failNextActivePatch"] = True
    state["held"] = []
    page.get_by_role("button", name="編輯 小新").click()
    page.get_by_role("button", name="啟用 小新").click()
    page.get_by_role("button", name="編輯 小新").click()
    page.get_by_label("小新 的名字").fill("新新")
    page.get_by_label("小新 的名字").press("Enter")
    assert len(state["held"]) == 2, f"停用和名字應該分開送，實際扣住 {len(state['held'])} 筆"
    # 先放行啟用失敗：畫面留著正在存的新名字，並顯示失敗通知
    first_held, second_held = state["held"]
    state["held"] = None
    handle(first_held)
    expect(page.get_by_text("暫時連不上，晚點再試")).to_be_visible()
    expect(page.get_by_role("button", name="編輯 新新")).to_be_visible()
    # 再放行改名成功：狀態維持已停用，改名照樣存進去
    handle(second_held)
    page.wait_for_timeout(800)
    patch_bodies_2 = [req[2] for req in state["requests"][before_split_2:] if req[0] == "PATCH"]
    assert patch_bodies_2 == [{"isActive": True}, {"name": "新新"}], patch_bodies_2
    assert (xiaoxin["name"], xiaoxin["isActive"]) == ("新新", False), xiaoxin
    expect(page.get_by_role("button", name="編輯 新新")).to_be_visible()
    expect(page.get_by_role("region", name="名單").locator("span[data-col=name]").last).to_have_text("新新")
    expect(page.get_by_role("region", name="名單").get_by_text("已停用")).to_have_count(2)

    # 前一次改名失敗（撞名），後面又改名和啟用：改名接著送最後那次，啟用也獨立存進去
    page.wait_for_timeout(2000)
    before_retry = len(state["requests"])
    state["held"] = []
    page.get_by_role("button", name="編輯 新新").click()
    page.get_by_label("新新 的名字").fill("小撞2")
    page.get_by_label("新新 的名字").press("Enter")
    page.get_by_role("button", name="編輯 小撞2").click()
    page.get_by_label("小撞2 的名字").fill("阿新")
    page.get_by_label("小撞2 的名字").press("Enter")
    page.get_by_role("button", name="編輯 阿新").click()
    page.get_by_role("button", name="啟用 阿新").click()
    assert len(state["held"]) == 2, f"名字和啟用應該分開送，實際扣住 {len(state['held'])} 筆"
    # 送出後別人才加進同名的人，所以第一個改名 PATCH 會回 409 duplicate_name
    state["members"].append({"id": "m-8", "name": "小撞2", "isActive": True})
    release_held()
    page.wait_for_timeout(800)
    patch_bodies = [req[2] for req in state["requests"][before_retry:] if req[0] == "PATCH"]
    assert [b for b in patch_bodies if "name" in b] == [{"name": "小撞2"}, {"name": "阿新"}], patch_bodies
    assert [b for b in patch_bodies if "isActive" in b] == [{"isActive": True}], patch_bodies
    assert (xiaoxin["name"], xiaoxin["isActive"]) == ("阿新", True), xiaoxin
    expect(page.get_by_role("button", name="編輯 阿新")).to_be_visible()

    # 改名到一半點別人的鉛筆（輸入框沒離開），另一列要打得開且前一個要套用
    page.get_by_role("button", name="編輯 阿義").click()
    page.get_by_label("阿義 的名字").fill("阿義哥")
    page.evaluate("() => document.querySelector('button[aria-label=\"編輯 小周\"]').click()")
    expect(page.get_by_label("小周 的名字")).to_have_count(1)
    expect(page.get_by_role("button", name="編輯 阿義哥")).to_be_visible()
    page.get_by_label("小周 的名字").press("Escape")
    page.wait_for_timeout(600)
    assert next(m for m in state["members"] if m["id"] == "m-0")["name"] == "阿義哥"
    page.go_back()
    expect(page.get_by_role("heading", name="花蓮三天兩夜")).to_be_visible()

    # 管理員關閉房間後，名單頁只能看
    state["status"] = "closed"
    page.reload(wait_until="networkidle")
    page.get_by_role("button", name="更多").click()
    page.get_by_role("menuitem", name="名單").click()
    expect(page.get_by_text("房間已關閉")).to_be_visible()
    expect(page.get_by_label("新增名字")).to_have_count(0)
    expect(page.get_by_role("button", name="編輯 阿義")).to_have_count(0)
    assert_aligned(page)
    assert_no_hscroll(page, "名單和停用的人")
    maybe_shot(page, "trip-members-closed.png")

    context.close()
    print("PASS: trip members flow")


def run_trip_settlement_flow(browser) -> None:
    """旅行換結算方式：只有開房的人能換，有付款紀錄先確認並標退回。"""
    state, handle = make_trip_api()
    state["items"] = [
        {"id": "i-1", "revision": 1, "name": "午餐", "price": 300, "payerId": "m-1", "editorId": "m-1",
         "splitMode": "equal", "weights": {"m-0": 1, "m-1": 0, "m-2": 0}},
        {"id": "i-2", "revision": 1, "name": "車票", "price": 300, "payerId": "m-2", "editorId": "m-2",
         "splitMode": "equal", "weights": {"m-0": 0, "m-1": 1, "m-2": 0}},
        {"id": "i-3", "revision": 1, "name": "門票", "price": 150, "payerId": "m-2", "editorId": "m-2",
         "splitMode": "equal", "weights": {"m-0": 1, "m-1": 0, "m-2": 0}},
    ]
    sample_payment = {
        "id": "p-1", "fromMemberId": "m-0", "toMemberId": "m-2", "amount": 200,
        "editorMemberId": "m-0", "revision": 1,
    }

    owner_context = browser.new_context(viewport={"width": 360, "height": 740})
    owner_context.route("**/api/**", handle)
    owner = owner_context.new_page()
    owner.add_init_script(
        "localStorage.setItem('signal:owner-key:TRPAAA', 'owner');"
        "localStorage.setItem('signal:member:TRPAAA', 'm-0');"
    )
    owner.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
    owner.get_by_role("button", name="結算").click()
    expect(owner.get_by_role("heading", name="結算", exact=True)).to_be_visible()

    tickets = owner.get_by_label("結算", exact=True).locator(".ticket-row")
    more = owner.get_by_role("button", name="更多")

    def method(label: str):
        return owner.get_by_role("menuitemradio", name=label)

    def fits(what: str) -> None:
        assert owner.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), f"{what}出現橫向捲軸"

    # 結算方式在「⋯」裡，預設互相抵銷。還沒有付款紀錄時直接換，不跳確認
    expect(tickets).to_have_count(1)
    expect(owner.get_by_text("結算方式")).to_have_count(0)
    more.click()
    expect(method("互相抵銷")).to_have_attribute("aria-checked", "true")
    expect(method("還給付款的人")).to_have_attribute("aria-checked", "false")
    fits("結算頁的選單")
    dot = method("互相抵銷").locator("[aria-hidden]").bounding_box()
    # 選單展開時會縮放，只看寬高有沒有一樣
    assert dot["width"] > 15 and abs(dot["width"] - dot["height"]) < 0.5, f"單選圓點變形：{dot}"
    maybe_shot(owner, "trip-settlement-menu.png")
    method("還給付款的人").click()
    expect(tickets).to_have_count(3)
    expect(owner.get_by_role("menu")).to_have_count(0)
    assert state["requests"][-1] == (
        "PUT", "/rooms/TRPAAA/manage/settlement", {"method": "direct"}
    ), state["requests"][-1]

    # 別人剛付款，畫面還沒更新：換成最新的內容，先問再換
    state["payments"].append(sample_payment)
    more.click()
    method("互相抵銷").click()
    dialog = owner.get_by_role("dialog", name="結算方式確認")
    expect(dialog.get_by_text("已有人付款，切換後如下")).to_be_visible()
    expect(dialog.locator(".ticket-row")).to_have_count(1)
    expect(dialog.locator(".ticket-row").first).to_contain_text("阿義→小美")
    expect(dialog.get_by_role("button", name="付款")).to_have_count(0)
    # 手機返回鍵只關確認視窗，還在結算頁
    owner.go_back()
    expect(dialog).to_have_count(0)
    expect(owner.get_by_role("heading", name="結算", exact=True)).to_be_visible()
    assert state["method"] == "direct"

    more.click()
    click_to_confirm(owner, method("互相抵銷"))
    dialog.get_by_role("button", name="切換").click()
    expect(tickets).to_have_count(1)
    assert state["requests"][-1] == (
        "PUT", "/rooms/TRPAAA/manage/settlement",
        {"method": "net", "confirmed": [{"fromMemberId": "m-0", "toMemberId": "m-2", "amount": 250}]},
    ), state["requests"][-1]

    # 換成還給付款的人，要退錢的標「退回」
    expect(owner.get_by_text("已切換")).to_have_css("opacity", "0", timeout=4000)
    more.click()
    click_to_confirm(owner, method("還給付款的人"))
    expect(dialog.locator(".ticket-row")).to_have_count(3)
    expect(dialog).to_contain_text("退回")
    fits("確認視窗")
    assert_aligned(owner)
    maybe_shot(owner, "trip-settlement-confirm.png")

    # 視窗開著時阿義又付了錢，列出來的跟著變
    sample_payment["amount"] = 230
    expect(dialog.locator(".ticket-row").last).to_contain_text("80", timeout=10_000)
    dialog.get_by_role("button", name="切換").click()
    expect(dialog).to_have_count(0)
    expect(tickets).to_have_count(3)
    expect(owner.get_by_text("退回")).to_have_count(0)
    assert_aligned(owner)
    maybe_shot(owner, "trip-settlement-direct.png")

    # 其他人的「⋯」沒有結算方式，開房的人換了之後會自己更新
    member_context = browser.new_context(viewport={"width": 360, "height": 740})
    member_context.route("**/api/**", handle)
    member = member_context.new_page()
    member.add_init_script("localStorage.setItem('signal:member:TRPAAA', 'm-1');")
    member.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
    member.get_by_role("button", name="結算").click()
    expect(member.get_by_label("結算", exact=True).locator(".ticket-row")).to_have_count(3)
    member.get_by_role("button", name="更多").click()
    expect(member.get_by_role("menuitem", name="收款帳號")).to_be_visible()
    expect(member.get_by_text("結算方式")).to_have_count(0)
    more.click()
    method("互相抵銷").click()
    dialog.get_by_role("button", name="切換").click()
    expect(member.get_by_label("結算", exact=True).locator(".ticket-row")).to_have_count(1, timeout=10_000)

    member_context.close()
    owner_context.close()

    # 6 個人 15 筆車票時，確認視窗不能超出畫面，清單要能捲動
    many_state, many_handle = make_trip_api()
    many_state["members"] = [
        {"id": f"m-{i}", "name": name, "isActive": True}
        for i, name in enumerate(["阿義", "小華", "小美", "阿明", "小芳", "大衛"])
    ]
    many_state["nextMember"] = 6
    idx = 0
    for i in range(6):
        for j in range(i + 1, 6):
            idx += 1
            many_state["items"].append({
                "id": f"i-{idx}",
                "revision": 1,
                "name": f"花費{idx}",
                "price": 100 + idx * 10,
                "payerId": f"m-{j}",
                "editorId": f"m-{j}",
                "splitMode": "equal",
                "weights": {f"m-{k}": 1 if k == i else 0 for k in range(6)},
            })
    many_state["payments"].append({
        "id": "p-1",
        "fromMemberId": "m-0",
        "toMemberId": "m-1",
        "amount": 50,
        "editorMemberId": "m-0",
        "revision": 1,
    })
    for width, height in [(360, 740), (390, 664)]:
        ctx = browser.new_context(viewport={"width": width, "height": height})
        ctx.route("**/api/**", many_handle)
        page = ctx.new_page()
        page.add_init_script(
            "localStorage.setItem('signal:owner-key:TRPAAA', 'owner');"
            "localStorage.setItem('signal:member:TRPAAA', 'm-0');"
        )
        page.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
        page.get_by_role("button", name="結算").click()
        page.get_by_role("button", name="更多").click()
        click_to_confirm(page, page.get_by_role("menuitemradio", name="還給付款的人"))
        many_dialog = page.get_by_role("dialog", name="結算方式確認")
        many_tickets = many_dialog.locator(".ticket-row")
        expect(many_tickets).to_have_count(15)
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), (
            f"{width}×{height} 確認視窗出現橫向捲軸"
        )
        scroll_box = many_dialog.locator("[data-list]").locator("..")
        metrics = scroll_box.evaluate(
            "el => ({ sh: el.scrollHeight, ch: el.clientHeight, sw: el.scrollWidth, cw: el.clientWidth })"
        )
        assert metrics["sh"] > metrics["ch"], f"{width}×{height} 清單沒有捲動：{metrics}"
        assert metrics["sw"] <= metrics["cw"], f"{width}×{height} 清單出現橫向捲軸：{metrics}"
        many_tickets.last.scroll_into_view_if_needed()
        expect(many_tickets.last).to_be_in_viewport()
        many_tickets.first.scroll_into_view_if_needed()
        expect(many_tickets.first).to_be_in_viewport()
        assert_aligned(page)
        ctx.close()

    print("PASS: trip settlement flow")


def run_trip_ai_link_flow(browser) -> None:
    """花費頁右上「⋯」的 AI 連結視窗：本人產生／重新產生／停用、房主停用與 360 寬排版。"""
    names = ["阿義", "小華", "小美"]
    owner_key = "owner-key-trip-secret"
    ai_links = {"m-1": "tok-old-1", "m-2": "tok-old-2"}
    counter = {"n": 0}
    state = {"status": "open", "requests": [], "failPost": False, "inactive": {"m-1"}}

    def handle(route):
        req = route.request
        path, _, _ = req.url.partition("?")
        api_path = path.split("/api", 1)[1]
        state["requests"].append((req.method, api_path, req.headers.get("x-owner-key")))
        if api_path == "/rooms/TRPAAA" and req.method == "GET":
            is_owner = req.headers.get("x-owner-key") == owner_key
            route.fulfill(json={
                "room": {"code": "TRPAAA", "name": "花蓮三天兩夜", "type": "trip", "status": state["status"]},
                "questions": [],
                "trip": {
                    "isOwner": is_owner,
                    "settlementMethod": "net",
                    "payments": [],
                    "members": [{"id": f"m-{i}", "name": name, "isActive": f"m-{i}" not in state["inactive"], "payment": None,
                                 "paid": 0, "share": 0, "sent": 0, "received": 0, "balance": 0}
                                for i, name in enumerate(names)],
                    "items": [],
                    "total": 0,
                    "transfers": [],
                },
            })
            return
        if api_path.endswith("/ai-link") and "/manage/members/" in api_path and req.method == "DELETE":
            if req.headers.get("x-owner-key") != owner_key:
                route.fulfill(status=403, json={"error": "forbidden"})
                return
            member_id = api_path.split("/manage/members/", 1)[1].split("/", 1)[0]
            ai_links.pop(member_id, None)
            route.fulfill(json={"status": "ok"})
            return
        if api_path == "/rooms/TRPAAA/manage/ai-links" and req.method == "GET":
            if req.headers.get("x-owner-key") != owner_key:
                route.fulfill(status=403, json={"error": "forbidden"})
                return
            # 故意回傳不同順序，確認視窗會照名單順序排並把停用的人放最後
            route.fulfill(json={
                "members": [{"id": f"m-{i}", "name": names[i], "aiLinkActive": f"m-{i}" in ai_links}
                            for i in (2, 1, 0)],
            })
            return
        if api_path.endswith("/ai-link") and "/members/" in api_path:
            member_id = api_path.split("/members/", 1)[1].split("/", 1)[0]
            if req.method == "GET":
                route.fulfill(json={"memberId": member_id, "active": member_id in ai_links})
                return
            if req.method == "POST":
                if state["failPost"]:
                    route.abort("failed")
                    return
                if state["status"] == "closed":
                    route.fulfill(status=409, json={"error": "room_closed"})
                    return
                counter["n"] += 1
                token = f"FAKE_AI_TOKEN_{counter['n']}_0123456789"
                ai_links[member_id] = token
                route.fulfill(status=201, json={
                    "memberId": member_id,
                    "aiLink": f"{BASE_URL}/api/mcp?ai={token}",
                })
                return
            if req.method == "DELETE":
                ai_links.pop(member_id, None)
                route.fulfill(json={"status": "ok"})
                return
        route.continue_()

    def open_ai_link(page):
        page.get_by_role("button", name="更多").click()
        page.get_by_role("menuitem", name="AI 連結").click()
        dialog = page.get_by_role("dialog", name="AI 連結")
        expect(dialog).to_be_visible()
        return dialog

    def check_width(page) -> None:
        assert_no_hscroll(page, "AI 連結")
        assert page.evaluate(
            "(() => { const d = document.querySelector('[role=dialog]'); return d.scrollWidth <= d.clientWidth + 1; })()"
        ), "AI 連結視窗可以左右捲"

    # 一般成員：只看得到自己的
    ai_links.pop("m-1")
    context = browser.new_context(viewport={"width": 360, "height": 740})
    context.route("**/api/**", handle)
    page = context.new_page()
    page.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
    page.get_by_role("radio", name="小華").click()
    page.get_by_role("button", name="更多").click()
    expect(page.get_by_role("menuitem", name="AI 連結")).to_be_visible()
    maybe_shot(page, "trip-ai-menu.png")
    page.keyboard.press("Escape")
    dialog = open_ai_link(page)
    expect(dialog.get_by_text("未產生")).to_be_visible()
    expect(dialog.get_by_text("其他人")).to_have_count(0)
    dialog.get_by_role("button", name="產生", exact=True).click()
    # 完整的連結不顯示在畫面上，點了才複製
    expect(dialog.get_by_role("button", name="複製 AI 連結")).to_be_visible()
    expect(dialog.get_by_text("/api/mcp?ai=…")).to_be_visible()
    expect(dialog.get_by_text("FAKE_AI_TOKEN")).to_have_count(0)
    check_width(page)
    expect(page.get_by_text("已產生")).to_have_css("opacity", "0", timeout=4000)
    maybe_shot(page, "trip-ai-member.png")

    # 重新產生要先確認，取消後回到 AI 連結視窗且不送出請求
    post_count = sum(1 for m, p, _ in state["requests"] if m == "POST" and p.endswith("/ai-link"))
    click_to_confirm(page, dialog.get_by_role("button", name="重新產生"))
    confirm = page.get_by_role("dialog", name="重新產生確認")
    expect(confirm).to_be_visible()
    expect(confirm.get_by_text("現在的連結會失效")).to_be_visible()
    check_width(page)
    maybe_shot(page, "trip-ai-regenerate-confirm.png")
    confirm.get_by_role("button", name="取消").click()
    expect(dialog).to_be_visible()
    expect(dialog.get_by_role("button", name="複製 AI 連結")).to_be_visible()
    assert sum(1 for m, p, _ in state["requests"] if m == "POST" and p.endswith("/ai-link")) == post_count

    # 確認後才重新產生
    click_to_confirm(page, dialog.get_by_role("button", name="重新產生"))
    confirm.get_by_role("button", name="重新產生").click()
    expect(page.get_by_text("已產生")).to_have_css("opacity", "1")
    assert ai_links["m-1"] == "FAKE_AI_TOKEN_2_0123456789"

    # 重新產生時斷網，要清掉舊連結避免複製到失效的
    state["failPost"] = True
    click_to_confirm(page, dialog.get_by_role("button", name="重新產生"))
    confirm.get_by_role("button", name="重新產生").click()
    expect(dialog.get_by_text("連不上網路")).to_be_visible()
    expect(dialog.get_by_role("button", name="複製 AI 連結")).to_have_count(0)
    expect(dialog.get_by_text("已啟用")).to_be_visible()
    state["failPost"] = False

    # 手機返回鍵只關視窗。重開後拿不到完整的連結，只能重新產生或停用
    page.go_back()
    expect(dialog).to_have_count(0)
    expect(page.get_by_role("heading", name="花蓮三天兩夜")).to_be_visible()
    open_ai_link(page)
    expect(dialog.get_by_text("已啟用")).to_be_visible()
    expect(dialog.get_by_role("button", name="複製 AI 連結")).to_have_count(0)
    dialog.get_by_role("button", name="停用").click()
    expect(dialog.get_by_text("未產生")).to_be_visible()
    assert "m-1" not in ai_links
    context.close()

    # 開房的人：看得到其他人哪些有啟用，可以停用
    ai_links["m-1"] = "tok-active-1"
    owner_ctx = browser.new_context(viewport={"width": 360, "height": 740})
    owner_ctx.add_init_script(f"localStorage.setItem('signal:owner-key:TRPAAA', '{owner_key}');")
    owner_ctx.route("**/api/**", handle)
    owner = owner_ctx.new_page()
    owner.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
    owner.get_by_role("radio", name="阿義").click()
    odialog = open_ai_link(owner)
    expect(odialog.get_by_role("button", name="停用 小華")).to_be_visible()
    expect(odialog.get_by_role("button", name="停用 小美")).to_be_visible()
    expect(odialog.get_by_role("button", name="停用 阿義")).to_have_count(0)
    # 停用的人（小華）排在最後並標「已停用」
    other_rows = odialog.get_by_role("region", name="其他人").locator("[data-col=name]")
    expect(other_rows.nth(0)).to_have_text("小美")
    expect(other_rows.nth(1)).to_have_text("小華")
    expect(odialog.get_by_role("region", name="其他人")).to_contain_text("已停用")
    assert_aligned(owner)
    check_width(owner)
    maybe_shot(owner, "trip-ai-owner.png")
    odialog.get_by_role("button", name="停用 小華").click()
    expect(odialog.get_by_role("button", name="停用 小華")).to_have_count(0)
    assert "m-1" not in ai_links
    owner.go_back()

    # 房間關閉後不能產生，還是能停用外流的連結
    state["status"] = "closed"
    owner.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
    open_ai_link(owner)
    expect(odialog.get_by_role("button", name="產生", exact=True)).to_be_disabled()
    odialog.get_by_role("button", name="停用 小美").click()
    expect(odialog.get_by_text("其他人")).to_have_count(0)
    assert not ai_links
    owner_ctx.close()
    print("PASS: trip AI link flow")



def run_trip_currency_flow(browser) -> None:
    """旅行花費記外幣：幣別平常收起來，選了外幣才填匯率，清單和刪除確認看得到原本的金額。"""
    state, handle = make_trip_api()
    context = browser.new_context(viewport={"width": 360, "height": 740})
    context.route("**/api/**", handle)
    page = context.new_page()
    page.goto(f"{BASE_URL}/r/TRPAAA", wait_until="networkidle")
    page.get_by_role("radio", name="阿義").click()
    dialog = page.get_by_role("dialog")

    def currency_row(text: str):
        return dialog.get_by_role("button", name=f"幣別 {text}", exact=True)

    # 平常收起來，只用台幣的人不用碰
    page.get_by_role("button", name="新增花費").click()
    expect(currency_row("TWD")).to_have_attribute("aria-expanded", "false")
    maybe_shot(page, "trip-currency-closed.png")
    dialog.get_by_label("花費名稱").fill("拉麵")
    currency_row("TWD").click()
    expect(dialog.get_by_role("radio", name="TWD")).to_have_attribute("aria-checked", "true")
    expect(dialog.get_by_label("匯率")).to_have_count(0)
    dialog.get_by_role("radio", name="JPY").click()
    dialog.get_by_label("價格").fill("1500")
    expect(dialog.get_by_label("價格")).to_have_value("1,500")

    # 沒填匯率就算收起來，按儲存也會打開並說明
    currency_row("JPY").click()
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog.get_by_role("alert")).to_have_text("填匯率")
    expect(currency_row("JPY")).to_have_attribute("aria-expanded", "true")
    for price, rate, message in (
        ("1500", "0", "匯率大於 0"),
        ("1500", "0.1234567", "6 位小數"),
        ("12.345", "0.215", "2 位小數"),
        ("1000000", "0.215", "換算後超過台幣 100,000"),
    ):
        dialog.get_by_label("價格").fill(price)
        dialog.get_by_label("匯率").fill(rate)
        dialog.get_by_role("button", name="儲存").click()
        expect(dialog.get_by_role("alert")).to_contain_text(message)
    assert state["requests"] == [], state["requests"]

    # 匯率欄位沒有固定範例數字，打 .5 和 .215 都能換算
    assert dialog.get_by_label("匯率").get_attribute("placeholder") is None
    dialog.get_by_label("價格").fill(".5")
    dialog.get_by_label("匯率").fill("32.15")
    expect(dialog.get_by_text("台幣 16")).to_be_visible()
    dialog.get_by_label("價格").fill("1000")
    dialog.get_by_label("匯率").fill(".215")
    expect(dialog.get_by_text("台幣 215")).to_be_visible()

    # 322.5 四捨五入成 323，分攤照台幣算
    dialog.get_by_label("價格").fill("1500")
    dialog.get_by_label("匯率").fill("0.215")
    expect(dialog.get_by_text("台幣 323")).to_be_visible()
    assert_no_hscroll(page, "選外幣")
    assert_aligned(page)
    maybe_shot(page, "trip-currency-open.png")
    dialog.get_by_role("button", name="分攤 平分 3 人").click()
    expect(currency_row("JPY × 0.215")).to_have_attribute("aria-expanded", "false")
    expect(dialog.get_by_text("107.67")).to_have_count(3)
    assert_aligned(page)
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog).to_have_count(0)
    assert state["requests"][-1] == ("POST", "/rooms/TRPAAA/items", {
        "name": "拉麵", "currency": "JPY", "originalAmount": 1500, "exchangeRate": 0.215,
        "payerId": "m-0", "editorId": "m-0", "splitMode": "equal",
        "weights": {"m-0": 1, "m-1": 1, "m-2": 1},
    }), state["requests"][-1]

    # 清單看得到原本的金額，總價用台幣
    expect(page.get_by_text("阿義 付款　JPY 1,500")).to_be_visible()
    expect(page.get_by_label("花費", exact=True)).to_contain_text("323")
    assert_no_hscroll(page, "外幣清單")
    assert_aligned(page)
    expect(page.get_by_text("已儲存")).to_have_css("opacity", "0", timeout=5000)
    maybe_shot(page, "trip-currency-list.png")

    # 打開時帶回原本的內容。換幣別要重新填匯率。別人先改過就換成最新的
    page.get_by_role("button", name="拉麵").click()
    expect(dialog.get_by_label("價格")).to_have_value("1,500")
    currency_row("JPY × 0.215").click()
    dialog.get_by_role("radio", name="USD").click()
    expect(dialog.get_by_label("匯率")).to_have_value("")
    dialog.get_by_label("匯率").fill("32.15")
    dialog.get_by_label("價格").fill("12.5")
    expect(dialog.get_by_text("台幣 402")).to_be_visible()
    state["items"][0].update(currency="EUR", originalAmount=10, exchangeRate=34.5, price=345, revision=2)
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog.get_by_text("內容已變更，請重新確認")).to_be_visible()
    expect(dialog.get_by_label("價格")).to_have_value("10")
    expect(dialog.get_by_label("匯率")).to_have_value("34.5")

    click_to_confirm(page, dialog.get_by_role("button", name="刪除"))
    confirm = page.get_by_role("dialog", name="刪除花費確認")
    expect(confirm).to_contain_text("EUR 10")
    expect(confirm).to_contain_text("345")
    confirm.get_by_role("button", name="取消").click()

    # 改回台幣
    if currency_row("EUR × 34.5").get_attribute("aria-expanded") == "false":
        currency_row("EUR × 34.5").click()
    dialog.get_by_role("radio", name="TWD").click()
    dialog.get_by_label("價格").fill("300")
    dialog.get_by_role("button", name="儲存").click()
    expect(dialog).to_have_count(0)
    expect(page.get_by_text("EUR 10")).to_have_count(0)
    assert state["requests"][-1][2]["price"] == 300 and "currency" not in state["requests"][-1][2]
    context.close()
    print("PASS: trip currency flow")


def main() -> int:
    server = None
    if "BASE_URL" not in os.environ:
        server = subprocess.Popen(
            ["npx", "next", "dev", "-p", str(PORT), "-H", "127.0.0.1"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            shell=os.name == "nt",
        )
    try:
        wait_for_server(BASE_URL)
        with sync_playwright() as p:
            browser = launch_browser(p)
            try:
                if os.environ.get("E2E_ONLY") == "trip":
                    run_trip_new_flow(browser)
                    run_trip_flow(browser)
                    run_trip_payments_flow(browser)
                    run_trip_members_flow(browser)
                    run_trip_settlement_flow(browser)
                    run_trip_ai_link_flow(browser)
                    run_trip_currency_flow(browser)
                    return 0
                run_599_flow(browser)
                run_100_flow(browser)
                run_batch_items_flow(browser)
                run_claim_flow(browser)
                run_fast_paid_flow(browser)
                run_edit_room_flow(browser)
                run_edit_conflict_flow(browser)
                run_vote_offline_flow(browser)
                run_payment_history_flow(browser)
                run_pending_item_flow(browser)
                run_entry_retry_flow(browser)
                run_scan_and_owner_flow(browser)
                run_modal_scrim_flow(browser)
                run_receipt_cat_flow(browser)
                run_receipt_quantity_flow(browser)
                run_egg_cat_flow(browser)
                run_paper_cat_flow(browser)
                run_new_room_scene_flow(browser)
                run_new_room_edge_flow(browser)
                run_reveal_cat_flow(browser)
                run_first_visit_flow(browser)
                run_trip_new_flow(browser)
                run_trip_flow(browser)
                run_trip_payments_flow(browser)
                run_trip_members_flow(browser)
                run_trip_settlement_flow(browser)
                run_trip_ai_link_flow(browser)
                run_trip_currency_flow(browser)
            finally:
                browser.close()
        return 0
    finally:
        if server is not None:
            server.terminate()
            try:
                server.wait(timeout=5)
            except Exception:
                server.kill()


if __name__ == "__main__":
    sys.exit(main())
