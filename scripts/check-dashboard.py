"""管理台只读冒烟测试。先启动本机 web 服务，安装 Playwright 和 Edge。"""
import argparse

from playwright.sync_api import expect, sync_playwright


def verify(page, port):
    errors = []
    unexpected = []
    page.on("pageerror", lambda err: errors.append(str(err)))

    def read_only(route):
        if route.request.method == "GET":
            route.continue_()
        else:
            unexpected.append(route.request.method)
            route.abort()

    page.route("**/*", read_only)
    page.set_default_timeout(20000)
    expect.set_options(timeout=20000)
    find = page.locator

    def tab(name):
        find(f'nav button[data-tab="{name}"]').click()
        find("main h1").wait_for()

    page.goto(f"http://127.0.0.1:{port}/")
    expect(find("main h1")).to_have_text("测试总览")
    expect(find(".metric")).to_have_count(4)
    cases = int(find(".ring strong").inner_text())
    find('[data-days="14"]').click()
    expect(find(".day-col")).to_have_count(14)
    if find(".day-col:enabled").count():
        day = find(".day-col:enabled").last
        date = day.get_attribute("data-day")
        total = day.locator(".day-volume").inner_text()
        day.click()
        expect(find("#reportDay")).to_have_value(date)
        expect(find("#reportStates button b").first).to_have_text(total)
        row = find("#reportList .runrow").first
        case_id = row.get_attribute("data-case")
        find("#reportQuery").fill(case_id)
        row.click()
        find("main .crumb").click()
        expect(find("#reportQuery")).to_have_value(case_id)
        expect(find("#reportDay")).to_have_value(date)
        tab("overview")

    find(".ring").click()
    expect(find("main .hero")).to_contain_text(f"{cases} / {cases}")
    if cases:
        find("tr.click").first.press("Enter")
        find("main .crumb").wait_for()
        page.keyboard.press("Escape")
        expect(find("#caseScope")).to_be_visible()
        find("#caseScope").select_option("blocked")
        with page.expect_request(lambda req: req.url.endswith("/api/cases")
                                 and req.headers.get("x-mtest-refresh") == "1"):
            find("#refresh").click()
        expect(find("#caseScope")).to_have_value("blocked")

    tab("coverage")
    if find("#roundCard").count():
        find("#covLatest").check()
        if find("[data-script]").count():
            find("[data-script]").last.click()
            find(".crumb").click()
            expect(find("#covLatest")).to_be_checked()
        find(".target-filters .text-action").click()
        expect(find("#covLatest")).not_to_be_checked()
    page.keyboard.press("Control+k")
    find("#findText").fill("001")
    find("#findList button").first.wait_for()
    page.keyboard.press("Enter")
    expect(find("#covQuery")).to_have_value("1")
    expect(find("#covRows tbody tr")).to_have_count(1)

    tab("batch")
    expect(find("#launch")).to_be_disabled()
    find("#selectReady").click()
    find("#clearPicked").click()
    expect(find("#launch")).to_be_disabled()
    page.set_viewport_size({"width": 390, "height": 844})
    for name in ("overview", "cases", "coverage", "reports", "assets", "batch", "data"):
        tab(name)
        width_ok = find(".pane-body").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        assert width_ok, f"{name} 页面出现横向溢出"
    assert not errors, errors
    assert not unexpected, unexpected
    print("管理台只读验证通过，已检查总览、筛选、详情返回、搜索、手动刷新和窄屏布局。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8090)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="msedge", headless=True)
        try:
            verify(browser.new_page(viewport={"width": 1366, "height": 850}), args.port)
        finally:
            browser.close()
