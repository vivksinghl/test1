import Foundation
import Combine

/// Central store managing all bookings and trips with persistence
class BookingStore: ObservableObject {
    @Published var bookings: [Booking] = []
    @Published var trips: [Trip] = []

    private let bookingsKey = "savedBookings"
    private let tripsKey = "savedTrips"

    init() {
        loadData()
    }

    // MARK: - Booking CRUD

    func addBooking(_ booking: Booking) {
        bookings.append(booking)
        saveData()
    }

    func addBookings(_ newBookings: [Booking]) {
        // Avoid duplicates based on confirmation code + date
        for booking in newBookings {
            let isDuplicate = bookings.contains { existing in
                !booking.confirmationCode.isEmpty &&
                existing.confirmationCode == booking.confirmationCode &&
                Calendar.current.isDate(existing.startDate, inSameDayAs: booking.startDate)
            }
            if !isDuplicate {
                bookings.append(booking)
            }
        }
        saveData()
    }

    func updateBooking(_ booking: Booking) {
        if let index = bookings.firstIndex(where: { $0.id == booking.id }) {
            bookings[index] = booking
            saveData()
        }
    }

    func deleteBooking(_ booking: Booking) {
        bookings.removeAll { $0.id == booking.id }
        // Remove from any trips
        for i in trips.indices {
            trips[i].bookingIDs.removeAll { $0 == booking.id }
        }
        saveData()
    }

    func deleteBookings(at offsets: IndexSet, from sortedBookings: [Booking]) {
        let idsToDelete = offsets.map { sortedBookings[$0].id }
        bookings.removeAll { idsToDelete.contains($0.id) }
        saveData()
    }

    // MARK: - Trip CRUD

    func addTrip(_ trip: Trip) {
        trips.append(trip)
        saveData()
    }

    func updateTrip(_ trip: Trip) {
        if let index = trips.firstIndex(where: { $0.id == trip.id }) {
            trips[index] = trip
            saveData()
        }
    }

    func deleteTrip(_ trip: Trip) {
        trips.removeAll { $0.id == trip.id }
        saveData()
    }

    // MARK: - Queries

    func bookings(for trip: Trip) -> [Booking] {
        bookings.filter { trip.bookingIDs.contains($0.id) }
            .sorted { $0.startDate < $1.startDate }
    }

    func upcomingBookings() -> [Booking] {
        bookings.filter { $0.startDate >= Date() }
            .sorted { $0.startDate < $1.startDate }
    }

    func pastBookings() -> [Booking] {
        bookings.filter { $0.endDate < Date() }
            .sorted { $0.startDate > $1.startDate }
    }

    var upcomingTrips: [Trip] {
        trips.filter { $0.endDate >= Date() }
            .sorted { $0.startDate < $1.startDate }
    }

    func gapsForTrip(_ trip: Trip) -> [PlanGap] {
        let tripBookings = bookings(for: trip)
        return GapAnalyzer.analyzeGaps(
            bookings: tripBookings,
            tripStart: trip.startDate,
            tripEnd: trip.endDate
        )
    }

    func assignBookingToTrip(bookingID: UUID, tripID: UUID) {
        if let index = trips.firstIndex(where: { $0.id == tripID }) {
            if !trips[index].bookingIDs.contains(bookingID) {
                trips[index].bookingIDs.append(bookingID)
                saveData()
            }
        }
    }

    // MARK: - Persistence

    private func saveData() {
        if let bookingsData = try? JSONEncoder().encode(bookings) {
            UserDefaults.standard.set(bookingsData, forKey: bookingsKey)
        }
        if let tripsData = try? JSONEncoder().encode(trips) {
            UserDefaults.standard.set(tripsData, forKey: tripsKey)
        }
    }

    private func loadData() {
        if let data = UserDefaults.standard.data(forKey: bookingsKey),
           let loaded = try? JSONDecoder().decode([Booking].self, from: data) {
            bookings = loaded
        }
        if let data = UserDefaults.standard.data(forKey: tripsKey),
           let loaded = try? JSONDecoder().decode([Trip].self, from: data) {
            trips = loaded
        }
    }
}
