import SwiftUI

struct DashboardView: View {
    @EnvironmentObject var bookingStore: BookingStore
    @EnvironmentObject var emailService: EmailService

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    // Header Card
                    headerCard

                    // Quick Stats
                    statsRow

                    // Upcoming Trip Card
                    if let nextTrip = bookingStore.upcomingTrips.first {
                        upcomingTripCard(nextTrip)
                    }

                    // Gap Alerts
                    gapAlertsSection

                    // Recent Bookings
                    recentBookingsSection
                }
                .padding()
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("Holiday Bookings")
        }
    }

    // MARK: - Header

    private var headerCard: some View {
        VStack(spacing: 12) {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Welcome Back!")
                        .font(.title2)
                        .fontWeight(.bold)
                    Text("You have \(bookingStore.upcomingBookings().count) upcoming bookings")
                        .font(.subheadline)
                        .foregroundColor(.secondary)
                }
                Spacer()
                Image(systemName: "airplane.circle.fill")
                    .font(.system(size: 44))
                    .foregroundColor(.blue)
            }
        }
        .padding()
        .background(
            RoundedRectangle(cornerRadius: 16)
                .fill(.blue.opacity(0.1))
        )
    }

    // MARK: - Stats

    private var statsRow: some View {
        HStack(spacing: 12) {
            statCard(
                icon: "calendar",
                value: "\(bookingStore.upcomingTrips.count)",
                label: "Trips",
                color: .blue
            )
            statCard(
                icon: "ticket.fill",
                value: "\(bookingStore.upcomingBookings().count)",
                label: "Bookings",
                color: .green
            )
            statCard(
                icon: "exclamationmark.triangle.fill",
                value: "\(totalGaps)",
                label: "Gaps",
                color: totalGaps > 0 ? .orange : .gray
            )
        }
    }

    private func statCard(icon: String, value: String, label: String, color: Color) -> some View {
        VStack(spacing: 8) {
            Image(systemName: icon)
                .font(.title3)
                .foregroundColor(color)
            Text(value)
                .font(.title2)
                .fontWeight(.bold)
            Text(label)
                .font(.caption)
                .foregroundColor(.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 16)
        .background(
            RoundedRectangle(cornerRadius: 12)
                .fill(Color(.systemBackground))
                .shadow(color: .black.opacity(0.05), radius: 4, y: 2)
        )
    }

    // MARK: - Upcoming Trip

    private func upcomingTripCard(_ trip: Trip) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Next Trip")
                    .font(.headline)
                Spacer()
                Text(daysUntil(trip.startDate))
                    .font(.caption)
                    .fontWeight(.medium)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .background(Capsule().fill(.blue.opacity(0.15)))
                    .foregroundColor(.blue)
            }

            VStack(alignment: .leading, spacing: 6) {
                Text(trip.name)
                    .font(.title3)
                    .fontWeight(.semibold)

                HStack {
                    Image(systemName: "mappin")
                    Text(trip.destination)
                }
                .font(.subheadline)
                .foregroundColor(.secondary)

                HStack {
                    Image(systemName: "calendar")
                    Text("\(formatDate(trip.startDate)) - \(formatDate(trip.endDate))")
                }
                .font(.subheadline)
                .foregroundColor(.secondary)
            }

            let gaps = bookingStore.gapsForTrip(trip)
            if !gaps.isEmpty {
                Divider()
                HStack {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundColor(.orange)
                    Text("\(gaps.count) gap\(gaps.count == 1 ? "" : "s") in your plan")
                        .font(.subheadline)
                        .foregroundColor(.orange)
                }
            }
        }
        .padding()
        .background(
            RoundedRectangle(cornerRadius: 16)
                .fill(Color(.systemBackground))
                .shadow(color: .black.opacity(0.08), radius: 6, y: 3)
        )
    }

    // MARK: - Gap Alerts

    private var gapAlertsSection: some View {
        Group {
            if !allGaps.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Plan Gaps")
                        .font(.headline)

                    ForEach(allGaps.prefix(3)) { gap in
                        GapAlertRow(gap: gap)
                    }

                    if allGaps.count > 3 {
                        Text("+ \(allGaps.count - 3) more gaps")
                            .font(.caption)
                            .foregroundColor(.secondary)
                    }
                }
            }
        }
    }

    // MARK: - Recent Bookings

    private var recentBookingsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Upcoming Bookings")
                .font(.headline)

            let upcoming = bookingStore.upcomingBookings()
            if upcoming.isEmpty {
                VStack(spacing: 12) {
                    Image(systemName: "tray")
                        .font(.largeTitle)
                        .foregroundColor(.secondary)
                    Text("No upcoming bookings")
                        .foregroundColor(.secondary)
                    Text("Scan your email or add bookings manually")
                        .font(.caption)
                        .foregroundColor(.secondary)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 30)
            } else {
                ForEach(upcoming.prefix(5)) { booking in
                    BookingRow(booking: booking)
                }
            }
        }
    }

    // MARK: - Helpers

    private var allGaps: [PlanGap] {
        bookingStore.upcomingTrips.flatMap { bookingStore.gapsForTrip($0) }
    }

    private var totalGaps: Int { allGaps.count }

    private func daysUntil(_ date: Date) -> String {
        let days = Calendar.current.dateComponents([.day], from: Date(), to: date).day ?? 0
        if days == 0 { return "Today!" }
        if days == 1 { return "Tomorrow" }
        return "In \(days) days"
    }

    private func formatDate(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "MMM d"
        return formatter.string(from: date)
    }
}

// MARK: - Subviews

struct GapAlertRow: View {
    let gap: PlanGap

    var gapColor: Color {
        switch gap.type {
        case .noAccommodation: return .orange
        case .noTransport: return .red
        case .freeDay: return .blue
        case .overlapConflict: return .purple
        }
    }

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: gap.type.iconName)
                .foregroundColor(gapColor)
                .frame(width: 30)

            VStack(alignment: .leading, spacing: 2) {
                Text(gap.description)
                    .font(.subheadline)
                    .fontWeight(.medium)
                Text(gap.suggestion)
                    .font(.caption)
                    .foregroundColor(.secondary)
                    .lineLimit(2)
            }

            Spacer()
        }
        .padding(12)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(gapColor.opacity(0.08))
        )
    }
}

struct BookingRow: View {
    let booking: Booking

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: booking.type.iconName)
                .font(.title3)
                .foregroundColor(.blue)
                .frame(width: 36, height: 36)
                .background(Circle().fill(.blue.opacity(0.1)))

            VStack(alignment: .leading, spacing: 2) {
                Text(booking.title)
                    .font(.subheadline)
                    .fontWeight(.medium)
                    .lineLimit(1)

                HStack {
                    if !booking.location.isEmpty {
                        Text(booking.location)
                    }
                    Text(formatDate(booking.startDate))
                }
                .font(.caption)
                .foregroundColor(.secondary)
            }

            Spacer()

            if booking.isFromEmail {
                Image(systemName: "envelope.fill")
                    .font(.caption)
                    .foregroundColor(.secondary)
            }
        }
        .padding(12)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(Color(.systemBackground))
                .shadow(color: .black.opacity(0.04), radius: 2, y: 1)
        )
    }

    private func formatDate(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "MMM d"
        return formatter.string(from: date)
    }
}
