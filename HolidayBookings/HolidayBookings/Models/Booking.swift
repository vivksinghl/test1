import Foundation

enum BookingType: String, Codable, CaseIterable, Identifiable {
    case flight = "Flight"
    case hotel = "Hotel"
    case carRental = "Car Rental"
    case activity = "Activity"
    case train = "Train"
    case cruise = "Cruise"
    case other = "Other"

    var id: String { rawValue }

    var iconName: String {
        switch self {
        case .flight: return "airplane"
        case .hotel: return "bed.double.fill"
        case .carRental: return "car.fill"
        case .activity: return "ticket.fill"
        case .train: return "tram.fill"
        case .cruise: return "ferry.fill"
        case .other: return "doc.text.fill"
        }
    }
}

struct Booking: Identifiable, Codable, Equatable {
    let id: UUID
    var type: BookingType
    var title: String
    var provider: String
    var confirmationCode: String
    var startDate: Date
    var endDate: Date
    var location: String
    var notes: String
    var emailSubject: String?
    var emailDate: Date?
    var isFromEmail: Bool

    init(
        id: UUID = UUID(),
        type: BookingType,
        title: String,
        provider: String = "",
        confirmationCode: String = "",
        startDate: Date,
        endDate: Date,
        location: String = "",
        notes: String = "",
        emailSubject: String? = nil,
        emailDate: Date? = nil,
        isFromEmail: Bool = false
    ) {
        self.id = id
        self.type = type
        self.title = title
        self.provider = provider
        self.confirmationCode = confirmationCode
        self.startDate = startDate
        self.endDate = endDate
        self.location = location
        self.notes = notes
        self.emailSubject = emailSubject
        self.emailDate = emailDate
        self.isFromEmail = isFromEmail
    }
}

struct Trip: Identifiable, Codable {
    let id: UUID
    var name: String
    var startDate: Date
    var endDate: Date
    var destination: String
    var bookingIDs: [UUID]

    init(
        id: UUID = UUID(),
        name: String,
        startDate: Date,
        endDate: Date,
        destination: String = "",
        bookingIDs: [UUID] = []
    ) {
        self.id = id
        self.name = name
        self.startDate = startDate
        self.endDate = endDate
        self.destination = destination
        self.bookingIDs = bookingIDs
    }
}
