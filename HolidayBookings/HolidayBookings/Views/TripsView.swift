import SwiftUI

struct TripsView: View {
    @EnvironmentObject var bookingStore: BookingStore
    @State private var showAddTrip = false

    var body: some View {
        NavigationStack {
            List {
                if bookingStore.trips.isEmpty {
                    VStack(spacing: 16) {
                        Image(systemName: "map")
                            .font(.system(size: 48))
                            .foregroundColor(.secondary)
                        Text("No trips yet")
                            .font(.headline)
                            .foregroundColor(.secondary)
                        Text("Create a trip to organize your bookings and detect plan gaps")
                            .font(.subheadline)
                            .foregroundColor(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 60)
                    .listRowSeparator(.hidden)
                } else {
                    ForEach(bookingStore.upcomingTrips) { trip in
                        NavigationLink(destination: TripDetailView(trip: trip)) {
                            TripRow(trip: trip)
                        }
                    }
                    .onDelete { offsets in
                        let tripsToDelete = offsets.map { bookingStore.upcomingTrips[$0] }
                        tripsToDelete.forEach { bookingStore.deleteTrip($0) }
                    }
                }
            }
            .listStyle(.plain)
            .navigationTitle("Trips")
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button(action: { showAddTrip = true }) {
                        Image(systemName: "plus")
                    }
                }
            }
            .sheet(isPresented: $showAddTrip) {
                AddTripView()
            }
        }
    }
}

struct TripRow: View {
    @EnvironmentObject var bookingStore: BookingStore
    let trip: Trip

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(trip.name)
                    .font(.headline)
                Spacer()
                let gaps = bookingStore.gapsForTrip(trip)
                if !gaps.isEmpty {
                    HStack(spacing: 4) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .font(.caption)
                        Text("\(gaps.count)")
                            .font(.caption)
                            .fontWeight(.bold)
                    }
                    .foregroundColor(.orange)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(Capsule().fill(.orange.opacity(0.15)))
                }
            }

            HStack {
                Image(systemName: "mappin")
                Text(trip.destination)
            }
            .font(.subheadline)
            .foregroundColor(.secondary)

            HStack {
                Image(systemName: "calendar")
                Text("\(formatDate(trip.startDate)) - \(formatDate(trip.endDate))")
                Spacer()
                Text("\(trip.bookingIDs.count) bookings")
                    .font(.caption)
                    .foregroundColor(.secondary)
            }
            .font(.subheadline)
            .foregroundColor(.secondary)
        }
        .padding(.vertical, 4)
    }

    private func formatDate(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "MMM d, yyyy"
        return formatter.string(from: date)
    }
}

// MARK: - Add Trip View

struct AddTripView: View {
    @EnvironmentObject var bookingStore: BookingStore
    @Environment(\.dismiss) var dismiss

    @State private var name = ""
    @State private var destination = ""
    @State private var startDate = Date()
    @State private var endDate = Calendar.current.date(byAdding: .day, value: 7, to: Date())!
    @State private var selectedBookingIDs: Set<UUID> = []

    var body: some View {
        NavigationStack {
            Form {
                Section("Trip Details") {
                    TextField("Trip Name (e.g., Barcelona Getaway)", text: $name)
                    TextField("Destination", text: $destination)
                }

                Section("Dates") {
                    DatePicker("Start", selection: $startDate, displayedComponents: .date)
                    DatePicker("End", selection: $endDate, displayedComponents: .date)
                }

                if !bookingStore.bookings.isEmpty {
                    Section("Add Bookings") {
                        ForEach(bookingStore.upcomingBookings()) { booking in
                            HStack {
                                Image(systemName: booking.type.iconName)
                                    .foregroundColor(.blue)
                                VStack(alignment: .leading) {
                                    Text(booking.title)
                                        .font(.subheadline)
                                    Text(formatDate(booking.startDate))
                                        .font(.caption)
                                        .foregroundColor(.secondary)
                                }
                                Spacer()
                                if selectedBookingIDs.contains(booking.id) {
                                    Image(systemName: "checkmark.circle.fill")
                                        .foregroundColor(.blue)
                                }
                            }
                            .contentShape(Rectangle())
                            .onTapGesture {
                                if selectedBookingIDs.contains(booking.id) {
                                    selectedBookingIDs.remove(booking.id)
                                } else {
                                    selectedBookingIDs.insert(booking.id)
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("New Trip")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") { createTrip() }
                        .disabled(name.isEmpty)
                        .fontWeight(.semibold)
                }
            }
        }
    }

    private func createTrip() {
        let trip = Trip(
            name: name,
            startDate: startDate,
            endDate: endDate,
            destination: destination,
            bookingIDs: Array(selectedBookingIDs)
        )
        bookingStore.addTrip(trip)
        dismiss()
    }

    private func formatDate(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "MMM d"
        return formatter.string(from: date)
    }
}
