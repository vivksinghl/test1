import SwiftUI

struct AddBookingView: View {
    @EnvironmentObject var bookingStore: BookingStore
    @Environment(\.dismiss) var dismiss

    @State private var type: BookingType = .flight
    @State private var title = ""
    @State private var provider = ""
    @State private var confirmationCode = ""
    @State private var startDate = Date()
    @State private var endDate = Date()
    @State private var location = ""
    @State private var notes = ""
    @State private var selectedTripID: UUID?

    var body: some View {
        NavigationStack {
            Form {
                Section("Booking Type") {
                    Picker("Type", selection: $type) {
                        ForEach(BookingType.allCases) { bookingType in
                            Label(bookingType.rawValue, systemImage: bookingType.iconName)
                                .tag(bookingType)
                        }
                    }
                }

                Section("Details") {
                    TextField("Title (e.g., London to Paris)", text: $title)
                    TextField("Provider (e.g., British Airways)", text: $provider)
                    TextField("Confirmation Code", text: $confirmationCode)
                        .textInputAutocapitalization(.characters)
                }

                Section("Dates") {
                    DatePicker("Start", selection: $startDate)
                    DatePicker("End", selection: $endDate)
                }

                Section("Location") {
                    TextField("Location", text: $location)
                }

                Section("Notes") {
                    TextEditor(text: $notes)
                        .frame(minHeight: 60)
                }

                if !bookingStore.trips.isEmpty {
                    Section("Assign to Trip") {
                        Picker("Trip", selection: $selectedTripID) {
                            Text("None").tag(nil as UUID?)
                            ForEach(bookingStore.upcomingTrips) { trip in
                                Text(trip.name).tag(trip.id as UUID?)
                            }
                        }
                    }
                }
            }
            .navigationTitle("Add Booking")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { saveBooking() }
                        .disabled(title.isEmpty)
                        .fontWeight(.semibold)
                }
            }
        }
    }

    private func saveBooking() {
        let booking = Booking(
            type: type,
            title: title,
            provider: provider,
            confirmationCode: confirmationCode,
            startDate: startDate,
            endDate: endDate,
            location: location,
            notes: notes
        )
        bookingStore.addBooking(booking)

        if let tripID = selectedTripID {
            bookingStore.assignBookingToTrip(bookingID: booking.id, tripID: tripID)
        }

        dismiss()
    }
}
