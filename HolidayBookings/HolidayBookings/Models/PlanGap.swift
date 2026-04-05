import Foundation

struct PlanGap: Identifiable {
    let id = UUID()
    let type: GapType
    let startDate: Date
    let endDate: Date
    let description: String
    let suggestion: String

    var durationDays: Int {
        Calendar.current.dateComponents([.day], from: startDate, to: endDate).day ?? 0
    }
}

enum GapType: String {
    case noAccommodation = "No Accommodation"
    case noTransport = "No Transport"
    case freeDay = "Free Day"
    case overlapConflict = "Overlap Conflict"

    var iconName: String {
        switch self {
        case .noAccommodation: return "bed.double"
        case .noTransport: return "airplane.departure"
        case .freeDay: return "calendar.badge.exclamationmark"
        case .overlapConflict: return "exclamationmark.triangle.fill"
        }
    }

    var colorName: String {
        switch self {
        case .noAccommodation: return "orange"
        case .noTransport: return "red"
        case .freeDay: return "blue"
        case .overlapConflict: return "purple"
        }
    }
}
