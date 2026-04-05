import SwiftUI

struct BookingsListView: View {
    @EnvironmentObject var bookingStore: BookingStore
    @State private var showAddBooking = false
    @State private var filterType: BookingType?
    @State private var showPast = false

    var filteredBookings: [Booking] {
        var result = showPast ? bookingStore.pastBookings() : bookingStore.upcomingBookings()
        if let filter = filterType {
            result = result.filter { $0.type == filter }
        }
        return result
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                // Filter chips
                filterBar

                List {
                    if filteredBookings.isEmpty {
                        emptyState
                    } else {
                        ForEach(filteredBookings) { booking in
                            NavigationLink(destination: BookingDetailView(booking: booking)) {
                                BookingListRow(booking: booking)
                            }
                        }
                        .onDelete { offsets in
                            bookingStore.deleteBookings(at: offsets, from: filteredBookings)
                        }
                    }
                }
                .listStyle(.plain)
            }
            .navigationTitle("Bookings")
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Picker("", selection: $showPast) {
                        Text("Upcoming").tag(false)
                        Text("Past").tag(true)
                    }
                    .pickerStyle(.segmented)
                    .frame(width: 180)
                }
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button(action: { showAddBooking = true }) {
                        Image(systemName: "plus")
                    }
                }
            }
            .sheet(isPresented: $showAddBooking) {
                AddBookingView()
            }
        }
    }

    private var filterBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                FilterChip(title: "All", isSelected: filterType == nil) {
                    filterType = nil
                }
                ForEach(BookingType.allCases) { type in
                    FilterChip(
                        title: type.rawValue,
                        icon: type.iconName,
                        isSelected: filterType == type
                    ) {
                        filterType = type
                    }
                }
            }
            .padding(.horizontal)
            .padding(.vertical, 8)
        }
        .background(Color(.systemBackground))
    }

    private var emptyState: some View {
        VStack(spacing: 16) {
            Image(systemName: "tray")
                .font(.system(size: 48))
                .foregroundColor(.secondary)
            Text(showPast ? "No past bookings" : "No upcoming bookings")
                .font(.headline)
                .foregroundColor(.secondary)
            Text("Scan your email or tap + to add a booking")
                .font(.subheadline)
                .foregroundColor(.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 60)
        .listRowSeparator(.hidden)
    }
}

struct FilterChip: View {
    let title: String
    var icon: String? = nil
    let isSelected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                if let icon {
                    Image(systemName: icon)
                        .font(.caption)
                }
                Text(title)
                    .font(.caption)
                    .fontWeight(.medium)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(
                Capsule().fill(isSelected ? .blue : Color(.systemGray5))
            )
            .foregroundColor(isSelected ? .white : .primary)
        }
    }
}

struct BookingListRow: View {
    let booking: Booking

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: booking.type.iconName)
                .font(.title3)
                .foregroundColor(.white)
                .frame(width: 40, height: 40)
                .background(Circle().fill(colorForType(booking.type)))

            VStack(alignment: .leading, spacing: 4) {
                Text(booking.title)
                    .font(.subheadline)
                    .fontWeight(.medium)
                    .lineLimit(1)

                HStack(spacing: 8) {
                    if !booking.provider.isEmpty {
                        Text(booking.provider)
                            .font(.caption)
                            .foregroundColor(.secondary)
                    }
                    if !booking.confirmationCode.isEmpty {
                        Text(booking.confirmationCode)
                            .font(.caption)
                            .fontWeight(.medium)
                            .foregroundColor(.blue)
                    }
                }

                HStack {
                    Text(formatDateRange(booking.startDate, booking.endDate))
                        .font(.caption2)
                        .foregroundColor(.secondary)
                    if !booking.location.isEmpty {
                        Text("  \(booking.location)")
                            .font(.caption2)
                            .foregroundColor(.secondary)
                            .lineLimit(1)
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }

    private func colorForType(_ type: BookingType) -> Color {
        switch type {
        case .flight: return .blue
        case .hotel: return .green
        case .carRental: return .orange
        case .activity: return .purple
        case .train: return .teal
        case .cruise: return .cyan
        case .other: return .gray
        }
    }

    private func formatDateRange(_ start: Date, _ end: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "MMM d"
        let startStr = formatter.string(from: start)
        if Calendar.current.isDate(start, inSameDayAs: end) {
            return startStr
        }
        return "\(startStr) - \(formatter.string(from: end))"
    }
}
