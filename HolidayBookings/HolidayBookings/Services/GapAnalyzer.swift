import Foundation

/// Analyzes a trip's bookings to find gaps in the travel plan.
/// Detects missing accommodation, missing transport between locations,
/// free days without activities, and booking overlaps/conflicts.
class GapAnalyzer {

    /// Analyze all bookings within a date range and find gaps
    static func analyzeGaps(bookings: [Booking], tripStart: Date, tripEnd: Date) -> [PlanGap] {
        var gaps: [PlanGap] = []

        let calendar = Calendar.current
        let sortedBookings = bookings.sorted { $0.startDate < $1.startDate }

        // 1. Check for accommodation gaps
        gaps.append(contentsOf: findAccommodationGaps(
            bookings: sortedBookings,
            tripStart: tripStart,
            tripEnd: tripEnd,
            calendar: calendar
        ))

        // 2. Check for transport gaps between different locations
        gaps.append(contentsOf: findTransportGaps(
            bookings: sortedBookings,
            calendar: calendar
        ))

        // 3. Check for free days (no activities planned)
        gaps.append(contentsOf: findFreeDays(
            bookings: sortedBookings,
            tripStart: tripStart,
            tripEnd: tripEnd,
            calendar: calendar
        ))

        // 4. Check for booking overlaps/conflicts
        gaps.append(contentsOf: findOverlaps(
            bookings: sortedBookings,
            calendar: calendar
        ))

        return gaps.sorted { $0.startDate < $1.startDate }
    }

    // MARK: - Accommodation Gaps

    private static func findAccommodationGaps(
        bookings: [Booking],
        tripStart: Date,
        tripEnd: Date,
        calendar: Calendar
    ) -> [PlanGap] {
        var gaps: [PlanGap] = []

        let hotelBookings = bookings
            .filter { $0.type == .hotel }
            .sorted { $0.startDate < $1.startDate }

        guard !hotelBookings.isEmpty else {
            // No hotel bookings at all for a multi-day trip
            let dayCount = calendar.dateComponents([.day], from: tripStart, to: tripEnd).day ?? 0
            if dayCount > 0 {
                gaps.append(PlanGap(
                    type: .noAccommodation,
                    startDate: tripStart,
                    endDate: tripEnd,
                    description: "No accommodation booked for entire trip",
                    suggestion: "Book a hotel or rental for your \(dayCount)-night stay"
                ))
            }
            return gaps
        }

        // Check gap before first hotel
        let startOfFirstHotel = calendar.startOfDay(for: hotelBookings[0].startDate)
        let tripStartDay = calendar.startOfDay(for: tripStart)
        if startOfFirstHotel > tripStartDay {
            let nights = calendar.dateComponents([.day], from: tripStartDay, to: startOfFirstHotel).day ?? 0
            if nights > 0 {
                gaps.append(PlanGap(
                    type: .noAccommodation,
                    startDate: tripStart,
                    endDate: hotelBookings[0].startDate,
                    description: "No accommodation for first \(nights) night\(nights == 1 ? "" : "s")",
                    suggestion: "Book accommodation from \(formatDate(tripStart)) to \(formatDate(hotelBookings[0].startDate))"
                ))
            }
        }

        // Check gaps between hotels
        for i in 0..<(hotelBookings.count - 1) {
            let currentEnd = calendar.startOfDay(for: hotelBookings[i].endDate)
            let nextStart = calendar.startOfDay(for: hotelBookings[i + 1].startDate)

            if currentEnd < nextStart {
                let nights = calendar.dateComponents([.day], from: currentEnd, to: nextStart).day ?? 0
                if nights > 0 {
                    gaps.append(PlanGap(
                        type: .noAccommodation,
                        startDate: hotelBookings[i].endDate,
                        endDate: hotelBookings[i + 1].startDate,
                        description: "\(nights) night\(nights == 1 ? "" : "s") without accommodation",
                        suggestion: "Book accommodation between \(hotelBookings[i].location) checkout and \(hotelBookings[i + 1].location) check-in"
                    ))
                }
            }
        }

        // Check gap after last hotel
        let endOfLastHotel = calendar.startOfDay(for: hotelBookings.last!.endDate)
        let tripEndDay = calendar.startOfDay(for: tripEnd)
        if endOfLastHotel < tripEndDay {
            let nights = calendar.dateComponents([.day], from: endOfLastHotel, to: tripEndDay).day ?? 0
            if nights > 0 {
                gaps.append(PlanGap(
                    type: .noAccommodation,
                    startDate: hotelBookings.last!.endDate,
                    endDate: tripEnd,
                    description: "No accommodation for last \(nights) night\(nights == 1 ? "" : "s")",
                    suggestion: "Book accommodation from \(formatDate(hotelBookings.last!.endDate)) to \(formatDate(tripEnd))"
                ))
            }
        }

        return gaps
    }

    // MARK: - Transport Gaps

    private static func findTransportGaps(
        bookings: [Booking],
        calendar: Calendar
    ) -> [PlanGap] {
        var gaps: [PlanGap] = []

        let locationBookings = bookings
            .filter { !$0.location.isEmpty }
            .sorted { $0.startDate < $1.startDate }

        // Find location changes without transport bookings
        var lastLocation = ""
        var lastEndDate = Date()

        for booking in locationBookings {
            let currentLocation = booking.location.lowercased()
            let isTransport = [.flight, .train, .carRental].contains(booking.type)

            if !lastLocation.isEmpty && !currentLocation.contains(lastLocation) && !lastLocation.contains(currentLocation) {
                // Location changed - check if there's a transport booking
                let hasTransport = bookings.contains { b in
                    let transportTypes: [BookingType] = [.flight, .train, .carRental]
                    return transportTypes.contains(b.type) &&
                           b.startDate >= lastEndDate &&
                           b.startDate <= booking.startDate
                }

                if !hasTransport && !isTransport {
                    gaps.append(PlanGap(
                        type: .noTransport,
                        startDate: lastEndDate,
                        endDate: booking.startDate,
                        description: "No transport booked between locations",
                        suggestion: "Book transport from \(lastLocation.capitalized) to \(currentLocation.capitalized)"
                    ))
                }
            }

            lastLocation = currentLocation
            lastEndDate = booking.endDate
        }

        return gaps
    }

    // MARK: - Free Days

    private static func findFreeDays(
        bookings: [Booking],
        tripStart: Date,
        tripEnd: Date,
        calendar: Calendar
    ) -> [PlanGap] {
        var gaps: [PlanGap] = []

        let dayCount = calendar.dateComponents([.day], from: tripStart, to: tripEnd).day ?? 0
        guard dayCount > 0 else { return gaps }

        // Check each day of the trip
        for dayOffset in 0..<dayCount {
            guard let dayStart = calendar.date(byAdding: .day, value: dayOffset, to: calendar.startOfDay(for: tripStart)),
                  let dayEnd = calendar.date(byAdding: .day, value: 1, to: dayStart) else {
                continue
            }

            let dayBookings = bookings.filter { booking in
                let bookingStart = calendar.startOfDay(for: booking.startDate)
                let bookingEnd = calendar.startOfDay(for: booking.endDate)
                let currentDay = calendar.startOfDay(for: dayStart)
                return currentDay >= bookingStart && currentDay <= bookingEnd
            }

            // Only flag if there are NO bookings at all (not even a hotel)
            let hasActivity = dayBookings.contains { $0.type == .activity }
            let hasHotel = dayBookings.contains { $0.type == .hotel }

            if !hasActivity && hasHotel {
                gaps.append(PlanGap(
                    type: .freeDay,
                    startDate: dayStart,
                    endDate: dayEnd,
                    description: "Free day - no activities planned",
                    suggestion: "Consider booking an activity or excursion for \(formatDate(dayStart))"
                ))
            }
        }

        return gaps
    }

    // MARK: - Overlap Detection

    private static func findOverlaps(
        bookings: [Booking],
        calendar: Calendar
    ) -> [PlanGap] {
        var gaps: [PlanGap] = []

        // Check bookings of the same type for overlaps
        let typeGroups = Dictionary(grouping: bookings) { $0.type }

        for (type, groupBookings) in typeGroups {
            // Skip activities - overlapping activities are fine
            guard type != .activity && type != .other else { continue }

            let sorted = groupBookings.sorted { $0.startDate < $1.startDate }
            for i in 0..<(sorted.count - 1) {
                if sorted[i].endDate > sorted[i + 1].startDate {
                    gaps.append(PlanGap(
                        type: .overlapConflict,
                        startDate: sorted[i + 1].startDate,
                        endDate: sorted[i].endDate,
                        description: "\(type.rawValue) bookings overlap",
                        suggestion: "'\(sorted[i].title)' and '\(sorted[i + 1].title)' overlap - review dates"
                    ))
                }
            }
        }

        return gaps
    }

    // MARK: - Helpers

    private static func formatDate(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .none
        return formatter.string(from: date)
    }
}
