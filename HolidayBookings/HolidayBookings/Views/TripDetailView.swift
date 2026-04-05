import SwiftUI

struct TripDetailView: View {
    @EnvironmentObject var bookingStore: BookingStore
    let trip: Trip

    var tripBookings: [Booking] {
        bookingStore.bookings(for: trip)
    }

    var gaps: [PlanGap] {
        bookingStore.gapsForTrip(trip)
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 20) {
                // Trip Header
                tripHeader

                // Gap Analysis Section
                if !gaps.isEmpty {
                    gapSection
                }

                // Timeline
                timelineSection

                // Bookings
                bookingsSection
            }
            .padding()
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle(trip.name)
        .navigationBarTitleDisplayMode(.inline)
    }

    // MARK: - Header

    private var tripHeader: some View {
        VStack(spacing: 12) {
            HStack {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Image(systemName: "mappin.circle.fill")
                            .foregroundColor(.blue)
                        Text(trip.destination)
                            .font(.title3)
                            .fontWeight(.semibold)
                    }

                    HStack {
                        Image(systemName: "calendar")
                            .foregroundColor(.secondary)
                        Text("\(formatDate(trip.startDate)) - \(formatDate(trip.endDate))")
                            .font(.subheadline)
                            .foregroundColor(.secondary)
                    }

                    Text("\(tripDuration) days  |  \(tripBookings.count) bookings")
                        .font(.caption)
                        .foregroundColor(.secondary)
                }
                Spacer()
            }

            // Coverage Bar
            coverageBar
        }
        .padding()
        .background(
            RoundedRectangle(cornerRadius: 16)
                .fill(Color(.systemBackground))
                .shadow(color: .black.opacity(0.06), radius: 6, y: 3)
        )
    }

    private var coverageBar: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Plan Coverage")
                    .font(.caption)
                    .fontWeight(.medium)
                Spacer()
                Text("\(coveragePercentage)%")
                    .font(.caption)
                    .fontWeight(.bold)
                    .foregroundColor(coveragePercentage >= 80 ? .green : .orange)
            }
            GeometryReader { geometry in
                ZStack(alignment: .leading) {
                    RoundedRectangle(cornerRadius: 4)
                        .fill(Color(.systemGray5))
                        .frame(height: 8)
                    RoundedRectangle(cornerRadius: 4)
                        .fill(coveragePercentage >= 80 ? .green : .orange)
                        .frame(width: geometry.size.width * CGFloat(coveragePercentage) / 100, height: 8)
                }
            }
            .frame(height: 8)
        }
    }

    // MARK: - Gap Section

    private var gapSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundColor(.orange)
                Text("Plan Gaps (\(gaps.count))")
                    .font(.headline)
            }

            ForEach(gaps) { gap in
                GapAlertRow(gap: gap)
            }
        }
    }

    // MARK: - Timeline

    private var timelineSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Timeline")
                .font(.headline)

            VStack(spacing: 0) {
                ForEach(Array(timelineItems.enumerated()), id: \.element.id) { index, item in
                    TimelineRow(
                        item: item,
                        isFirst: index == 0,
                        isLast: index == timelineItems.count - 1
                    )
                }
            }
        }
    }

    // MARK: - Bookings

    private var bookingsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Bookings")
                .font(.headline)

            if tripBookings.isEmpty {
                VStack(spacing: 8) {
                    Text("No bookings assigned yet")
                        .foregroundColor(.secondary)
                    Text("Add bookings from the Bookings tab and assign them to this trip")
                        .font(.caption)
                        .foregroundColor(.secondary)
                }
                .frame(maxWidth: .infinity)
                .padding()
            } else {
                ForEach(tripBookings) { booking in
                    NavigationLink(destination: BookingDetailView(booking: booking)) {
                        BookingRow(booking: booking)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    // MARK: - Helpers

    private var tripDuration: Int {
        Calendar.current.dateComponents([.day], from: trip.startDate, to: trip.endDate).day ?? 0
    }

    private var coveragePercentage: Int {
        let totalDays = max(tripDuration, 1)
        let coveredDays = Set(tripBookings.flatMap { booking -> [Date] in
            var dates: [Date] = []
            var current = Calendar.current.startOfDay(for: booking.startDate)
            let end = Calendar.current.startOfDay(for: booking.endDate)
            while current <= end {
                dates.append(current)
                current = Calendar.current.date(byAdding: .day, value: 1, to: current)!
            }
            return dates
        }).count
        return min(100, (coveredDays * 100) / totalDays)
    }

    private var timelineItems: [TimelineItem] {
        var items: [TimelineItem] = []

        // Add bookings as timeline items
        for booking in tripBookings {
            items.append(TimelineItem(
                date: booking.startDate,
                title: booking.title,
                subtitle: booking.type.rawValue,
                iconName: booking.type.iconName,
                color: .blue,
                isGap: false
            ))
        }

        // Add gaps as timeline items
        for gap in gaps {
            items.append(TimelineItem(
                date: gap.startDate,
                title: gap.description,
                subtitle: gap.suggestion,
                iconName: gap.type.iconName,
                color: gap.type == .overlapConflict ? .purple : .orange,
                isGap: true
            ))
        }

        return items.sorted { $0.date < $1.date }
    }

    private func formatDate(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "MMM d, yyyy"
        return formatter.string(from: date)
    }
}

// MARK: - Timeline Item

struct TimelineItem: Identifiable {
    let id = UUID()
    let date: Date
    let title: String
    let subtitle: String
    let iconName: String
    let color: Color
    let isGap: Bool
}

struct TimelineRow: View {
    let item: TimelineItem
    let isFirst: Bool
    let isLast: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            // Date column
            VStack {
                Text(formatDay(item.date))
                    .font(.caption2)
                    .fontWeight(.bold)
                Text(formatMonth(item.date))
                    .font(.caption2)
                    .foregroundColor(.secondary)
            }
            .frame(width: 36)

            // Timeline dot and line
            VStack(spacing: 0) {
                if !isFirst {
                    Rectangle()
                        .fill(Color(.systemGray4))
                        .frame(width: 2, height: 12)
                }
                Circle()
                    .fill(item.isGap ? .orange : .blue)
                    .frame(width: 10, height: 10)
                if !isLast {
                    Rectangle()
                        .fill(Color(.systemGray4))
                        .frame(width: 2, height: 30)
                }
            }

            // Content
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Image(systemName: item.iconName)
                        .font(.caption)
                        .foregroundColor(item.color)
                    Text(item.title)
                        .font(.subheadline)
                        .fontWeight(.medium)
                        .lineLimit(1)
                }
                Text(item.subtitle)
                    .font(.caption)
                    .foregroundColor(.secondary)
                    .lineLimit(2)
            }
            .padding(.vertical, 4)

            Spacer()
        }
    }

    private func formatDay(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "d"
        return formatter.string(from: date)
    }

    private func formatMonth(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "MMM"
        return formatter.string(from: date)
    }
}
