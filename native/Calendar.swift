// 该工具仅通过标准输出返回本次查询结果。授权与读取分开，只有用户在小窝开启开关时才允许弹出授权框。
import Foundation
import EventKit

func finish(_ status: String, _ events: [[String: Any]] = []) -> Never {
    let payload: [String: Any] = ["status": status, "events": events]
    guard let data = try? JSONSerialization.data(withJSONObject: payload) else { exit(1) }
    FileHandle.standardOutput.write(data)
    exit(0)
}

func access() -> String {
    let value = EKEventStore.authorizationStatus(for: .event)
    if value == .notDetermined { return "unrequested" }
    if #available(macOS 14, *) {
        if value == .fullAccess { return "ready" }
        if value == .writeOnly { return "writeOnly" }
    } else if value == .authorized { return "ready" }
    return "denied"
}

func read(_ store: EKEventStore) -> Never {
    let now = Date()
    let calendar = Calendar.current
    let start = calendar.startOfDay(for: now)
    guard let tomorrow = calendar.date(byAdding: .day, value: 1, to: start) else { finish("error") }
    // 临近午夜时覆盖明天最初的十分钟，避免漏掉零点刚过的会议。简报页只列今天的日程。
    let end = max(tomorrow, now.addingTimeInterval(601))
    let predicate = store.predicateForEvents(withStart: start, end: end, calendars: nil)
    var rows = [[String: Any]]()
    for event in store.events(matching: predicate) {
        guard event.status != .canceled, let from = event.startDate, let to = event.endDate else { continue }
        if event.attendees?.contains(where: { $0.isCurrentUser && $0.participantStatus == .declined }) == true {
            continue
        }
        // 不输出参会人、备注、账户或会议链接。毫秒时间戳让 JS 能直接和 Date.now() 比较。
        rows.append(["key": event.calendarItemIdentifier,
                     "title": String((event.title ?? "").prefix(160)),
                     "start": Int(from.timeIntervalSince1970 * 1000),
                     "end": Int(to.timeIntervalSince1970 * 1000), "allDay": event.isAllDay])
    }
    finish("ready", rows)
}

let mode = CommandLine.arguments.last
let status = access()
guard mode == "--read" || mode == "--request" else { finish(status) }
// 授权与查询分别启动。授权完成时只返回状态，由仍开启同步的主进程决定是否发起读取。
if mode == "--read" {
    guard status == "ready" else { finish(status) }
    read(EKEventStore())
}
guard mode == "--request" && (status == "unrequested" || status == "writeOnly") else { finish(status) }
let store = EKEventStore()
let completion: EKEventStoreRequestAccessCompletionHandler = { granted, error in
    if !granted { finish(access() == "denied" ? "denied" : "error") }
    finish("ready")
}
if #available(macOS 14, *) {
    store.requestFullAccessToEvents(completion: completion)
} else {
    store.requestAccess(to: .event, completion: completion)
}
dispatchMain()
