import { Router } from "express";
import { authenticateToken, requireRole } from "../../../middleware/authenticateToken.js";
import { Op } from "sequelize";
import {
    Appointment,
    Patient as PatientModel,
    Doctor,
    Specialities,
    AppointmentStatus,
    AppointmentHistory,
} from "../../../models/associations.js";
import {
    markPatientNotificationsRead,
    markAllPatientNotificationsRead,
    getPatientUnreadNotificationCountResponse,
    getPatientAppointmentActivityDetailsResponse,
    listPatientNotifications,
    savePatientNotificationChannel,
    savePatientNotificationPreferences,
} from "../controllers/notificationController.js";
import {
    deletePatientAccount,
    removePatientProfilePhoto,
    savePatientProfile,
    savePatientProfilePhoto,
    requestPatientPhoneVerificationCode,
    verifyPatientPhoneCode,
} from "../controllers/profileController.js";
import {
    listAvailableSpecialties,
    listAvailableDoctors,
    listAvailableTimeSlots,
    createPatientAppointment,
    listReschedulableAppointments,
    updatePatientAppointmentTime,
    cancelPatientAppointmentRequest,
} from "../controllers/appointmentController.js";
import {
    canPatientCancelAppointment,
    canPatientRescheduleAppointment,
} from "../services/appointmentRescheduleEligibility.js";
import { getReschedulableAppointments } from "../services/appointmentService.js";
import {
    getPatientChannelStates,
    getPatientUnreadNotificationCount,
    getPatientNotificationSettings,
    notificationEvents,
} from "../services/notificationService.js";
import { getPatientProfile } from "../services/profileService.js";
import {
    getPatientClinicalHistory,
    getPatientClinicalHistoryDetail,
} from "../services/clinicalHistoryService.js";
import { AppointmentError } from "../errors/appointmentError.js";
import { getPatientAppointmentList } from "../services/patientAppointmentListService.js";
import {
    getDepartments,
    getMunicipalities,
} from "../../../shared/services/colombiaLocationService.js";

// Define the routes available to patients.
const patientRoutes = Router();
const appointmentStats = [
    { key: "all", label: "Total de citas", status: null },
    { key: "confirmed", label: "Confirmadas", status: "Confirmed" },
    { key: "attended", label: "Atendidas", status: "Attended" },
    { key: "cancelled", label: "Cancelada", status: "Cancelled" },
    { key: "no-show", label: "No asistió", status: "No Show" },
];

async function getPatientHeader(userId) {
    const patient = await PatientModel.findOne({
        where: { user_id: userId },
        attributes: ["first_name", "last_name", "profile_photo_url"],
    });
    const notificationCount = patient ? await getPatientUnreadNotificationCount(userId) : 0;
    return {
        patientName: patient ? `${patient.first_name} ${patient.last_name}` : "Paciente",
        patientPhotoUrl: patient?.profile_photo_url || null,
        notificationCount,
        notificationCountUrl: "/api/patient/notifications/unread-count",
        notificationLabel: notificationCount
            ? `Notificaciones, ${notificationCount} sin leer`
            : "Notificaciones",
    };
}

patientRoutes.get(
    "/api/patient/notifications",
    authenticateToken,
    requireRole("Patient"),
    listPatientNotifications,
);

patientRoutes.get(
    "/api/patient/notifications/unread-count",
    authenticateToken,
    requireRole("Patient"),
    getPatientUnreadNotificationCountResponse,
);

patientRoutes.get(
    "/api/patient/notifications/appointment-activity/:historyId",
    authenticateToken,
    requireRole("Patient"),
    getPatientAppointmentActivityDetailsResponse,
);

patientRoutes.patch(
    "/api/patient/notifications/read",
    authenticateToken,
    requireRole("Patient"),
    markPatientNotificationsRead,
);

patientRoutes.patch(
    "/api/patient/notifications/read-all",
    authenticateToken,
    requireRole("Patient"),
    markAllPatientNotificationsRead,
);

patientRoutes.patch(
    "/api/patient/notifications/channel",
    authenticateToken,
    requireRole("Patient"),
    savePatientNotificationChannel,
);

patientRoutes.patch(
    "/api/patient/notifications/preferences",
    authenticateToken,
    requireRole("Patient"),
    savePatientNotificationPreferences,
);

patientRoutes.put(
    "/api/patient/profile",
    authenticateToken,
    requireRole("Patient"),
    savePatientProfile,
);

patientRoutes.post(
    "/api/patient/profile/phone-verification/request",
    authenticateToken,
    requireRole("Patient"),
    requestPatientPhoneVerificationCode,
);

patientRoutes.post(
    "/api/patient/profile/phone-verification/verify",
    authenticateToken,
    requireRole("Patient"),
    verifyPatientPhoneCode,
);

patientRoutes.post(
    "/api/patient/profile/photo",
    authenticateToken,
    requireRole("Patient"),
    savePatientProfilePhoto,
);

patientRoutes.delete(
    "/api/patient/profile/photo",
    authenticateToken,
    requireRole("Patient"),
    removePatientProfilePhoto,
);

patientRoutes.delete(
    "/api/patient/profile",
    authenticateToken,
    requireRole("Patient"),
    deletePatientAccount,
);

// Return active specialties available for appointment booking.
patientRoutes.get(
    "/api/patient/specialties",
    authenticateToken,
    requireRole("Patient"),
    listAvailableSpecialties,
);

// Return active doctors for the selected specialty.
patientRoutes.get(
    "/api/patient/specialties/:specialtyId/doctors",
    authenticateToken,
    requireRole("Patient"),
    listAvailableDoctors,
);

// Return bookable times for a selected doctor and local date.
patientRoutes.get(
    "/api/patient/doctors/:doctorId/availability",
    authenticateToken,
    requireRole("Patient"),
    listAvailableTimeSlots,
);

// Create an appointment for the authenticated patient.
patientRoutes.post(
    "/api/patient/appointments",
    authenticateToken,
    requireRole("Patient"),
    createPatientAppointment,
);

patientRoutes.get(
    "/api/patient/appointments/reschedulable",
    authenticateToken,
    requireRole("Patient"),
    listReschedulableAppointments,
);

patientRoutes.post(
    "/api/patient/appointments/:appointmentId/reschedule",
    authenticateToken,
    requireRole("Patient"),
    updatePatientAppointmentTime,
);

// Cancel an appointment through the authenticated patient's portal.
patientRoutes.post(
    "/api/patient/appointments/:appointmentId/cancel",
    authenticateToken,
    requireRole("Patient"),
    cancelPatientAppointmentRequest,
);
// Render the patient dashboard with authentication and role authorization.
patientRoutes.get(
    "/patient/dashboard",
    authenticateToken,
    requireRole("Patient"),
    async (req, res, next) => {
        try {
            const patient = await PatientModel.findOne({
                where: { user_id: req.auth.userId },
                attributes: ["id"],
            });
            // Show the five closest upcoming confirmed appointments on the dashboard.
            const upcomingAppointments = patient
                ? await Appointment.findAll({
                      where: {
                          patient_id: patient.id,
                          start_at: { [Op.gt]: new Date() },
                      },
                      include: [
                          { model: Doctor, as: "doctor", attributes: ["display_name"] },
                          { model: Specialities, as: "specialty", attributes: ["name"] },
                          {
                              model: AppointmentStatus,
                              as: "status",
                              attributes: ["name"],
                              where: { name: "Confirmed" },
                              required: true,
                          },
                      ],
                      order: [["start_at", "ASC"]],
                      limit: 5,
                  })
                : [];
            const storedNextAppointment = patient
                ? await Appointment.findOne({
                      where: {
                          patient_id: patient.id,
                          end_at: { [Op.gt]: new Date() },
                      },
                      include: [
                          {
                              model: AppointmentStatus,
                              as: "status",
                              required: true,
                              where: { name: { [Op.in]: ["Confirmed", "In Progress"] } },
                              attributes: ["name"],
                          },
                          {
                              model: Doctor,
                              as: "doctor",
                              required: true,
                              attributes: ["id", "display_name", "profile_photo_url"],
                          },
                          {
                              model: Specialities,
                              as: "specialty",
                              required: true,
                              attributes: ["name"],
                          },
                          {
                              model: AppointmentHistory,
                              as: "history",
                              attributes: [
                                  "event_type",
                                  "previous_values",
                                  "new_values",
                                  "occurred_at",
                              ],
                          },
                      ],
                      order: [["start_at", "ASC"]],
                  })
                : null;
            const nextAppointment = storedNextAppointment
                ? storedNextAppointment.get({ plain: true })
                : null;

            if (nextAppointment) {
                // Prepare the doctor label and patient rescheduling eligibility.
                nextAppointment.doctor_label =
                    nextAppointment.doctor.display_name || "Médico asignado";
                nextAppointment.history = nextAppointment.history
                    .filter((event) => event.event_type === "Rescheduled")
                    .sort(
                        (first, second) =>
                            new Date(first.occurred_at).getTime() -
                            new Date(second.occurred_at).getTime(),
                    );
                nextAppointment.can_reschedule = canPatientRescheduleAppointment(nextAppointment);
                nextAppointment.can_cancel = canPatientCancelAppointment(nextAppointment);
            }

            return res.render("patient/dashboard", {
                pageTitle: "Panel del paciente | SaludVital",
                activeNav: "home",
                nextAppointment,
                upcomingAppointments: upcomingAppointments.map((appointment) =>
                    appointment.get({ plain: true }),
                ),
                notificationChannelStates: patient
                    ? await getPatientChannelStates(patient.id)
                    : { WhatsApp: false, SMS: false, Email: false },
                notificationPreferencesAvailable: Boolean(patient),
                ...(await getPatientHeader(req.auth.userId)),
            });
        } catch (error) {
            return next(error);
        }
    },
);

// Render the authenticated patient's appointment history and upcoming visits.
patientRoutes.get(
    "/patient/appointments",
    authenticateToken,
    requireRole("Patient"),
    async (req, res, next) => {
        try {
            const previewMode = process.env.NODE_ENV !== "production" && req.query.preview === "1";
            const appointmentList = previewMode
                ? null
                : await getPatientAppointmentList(req.auth.userId, req.query);
            const storedAppointments = appointmentList?.appointments || [];
            const previewAppointments = [
                {
                    id: "demo-1",
                    start_at: "2026-11-15T15:00:00.000Z",
                    status: { name: "Confirmed" },
                    specialty: { name: "Medicina General" },
                    doctor_label: "Dr. Carlos Ramírez",
                },
                {
                    id: "demo-2",
                    start_at: "2026-11-20T13:00:00.000Z",
                    status: { name: "In Progress" },
                    specialty: { name: "Dermatología" },
                    doctor_label: "Dra. Ana Torres",
                },
                {
                    id: "demo-3",
                    start_at: "2026-09-03T13:00:00.000Z",
                    status: { name: "Attended" },
                    specialty: { name: "Oftalmología" },
                    doctor_label: "Dr. Luis Gómez",
                },
                {
                    id: "demo-4",
                    start_at: "2026-08-12T15:00:00.000Z",
                    status: { name: "Cancelled" },
                    specialty: { name: "Cardiología" },
                    doctor_label: "Dr. Andrés Silva",
                },
                {
                    id: "demo-5",
                    start_at: "2026-12-05T16:00:00.000Z",
                    status: { name: "Confirmed" },
                    specialty: { name: "Pediatría" },
                    doctor_label: "Dra. Laura Vélez",
                },
            ];
            const now = Date.now();
            const appointments = (previewMode ? previewAppointments : storedAppointments).map(
                (item) => {
                    const appointment =
                        typeof item.get === "function" ? item.get({ plain: true }) : item;
                    appointment.history = (appointment.history || [])
                        .filter((event) => ["Rescheduled", "Cancelled"].includes(event.event_type))
                        .sort(
                            (first, second) =>
                                new Date(first.occurred_at).getTime() -
                                new Date(second.occurred_at).getTime(),
                        );
                    appointment.can_reschedule =
                        !previewMode && canPatientRescheduleAppointment(appointment, now);
                    return appointment;
                },
            );
            return res.render("patient/appointments", {
                pageTitle: "Mis citas | SaludVital",
                activeNav: "appointments",
                appointments,
                appointmentStats: previewMode
                    ? appointmentStats.map((stat) => ({
                          ...stat,
                          count: stat.status
                              ? previewAppointments.filter(
                                    (appointment) => appointment.status.name === stat.status,
                                ).length
                              : previewAppointments.length,
                      }))
                    : appointmentList.stats,
                specialties: previewMode
                    ? [
                          ...new Set(
                              previewAppointments
                                  .map((item) => item.specialty?.name)
                                  .filter(Boolean),
                          ),
                      ]
                    : appointmentList.specialties,
                filters: previewMode
                    ? { filter: "all", status: "", search: "", specialty: "" }
                    : appointmentList.filters,
                pagination: previewMode
                    ? {
                          page: 1,
                          pageSize: 10,
                          total: previewAppointments.length,
                          totalPages: 1,
                          firstResult: 1,
                          lastResult: previewAppointments.length,
                      }
                    : appointmentList.pagination,
                ...(await getPatientHeader(req.auth.userId)),
                previewMode,
                previewAvailable: process.env.NODE_ENV !== "production",
            });
        } catch (error) {
            return next(error);
        }
    },
);

// Render the patient appointment booking interface.
patientRoutes.get(
    "/patient/appointments/new",
    authenticateToken,
    requireRole("Patient"),
    async (req, res, next) => {
        try {
            return res.render("patient/request-appointment", {
                pageTitle: "Pedir una nueva cita | SaludVital",
                activeNav: "book",
                ...(await getPatientHeader(req.auth.userId)),
            });
        } catch (error) {
            return next(error);
        }
    },
);

patientRoutes.get(
    "/patient/appointments/reschedule",
    authenticateToken,
    requireRole("Patient"),
    async (req, res, next) => {
        try {
            const appointments = (await getReschedulableAppointments(req.auth.userId)).map((item) =>
                item.get({ plain: true }),
            );
            const requestedAppointmentId = Number(req.query.appointmentId);
            const selectedAppointmentId = appointments.some(
                (appointment) => appointment.id === requestedAppointmentId,
            )
                ? requestedAppointmentId
                : null;

            return res.render("patient/reschedule-appointment", {
                pageTitle: "Reprogramar cita | SaludVital",
                activeNav: "reschedule",
                ...(await getPatientHeader(req.auth.userId)),
                appointments,
                selectedAppointmentId,
            });
        } catch (error) {
            return next(error);
        }
    },
);

patientRoutes.get(
    "/patient/notifications",
    authenticateToken,
    requireRole("Patient"),
    async (req, res, next) => {
        try {
            const notificationSettings = await getPatientNotificationSettings(req.auth.userId);
            return res.render("patient/notifications", {
                pageTitle: "Notificaciones | SaludVital",
                activeNav: "notifications",
                welcomeMessage: "Configura tus notificaciones y mantente siempre informado.",
                ...(await getPatientHeader(req.auth.userId)),
                notificationEvents,
                ...notificationSettings,
            });
        } catch (error) {
            return next(error);
        }
    },
);

patientRoutes.get(
    "/api/patient/clinical-history/:consultationId",
    authenticateToken,
    requireRole("Patient"),
    async (req, res, next) => {
        try {
            const consultation = await getPatientClinicalHistoryDetail(
                req.auth.userId,
                req.params.consultationId,
            );
            return res.json({ consultation });
        } catch (error) {
            if (error instanceof AppointmentError) {
                return res.status(error.statusCode).json({ message: error.message });
            }
            return next(error);
        }
    },
);

patientRoutes.get(
    "/patient/clinical-history",
    authenticateToken,
    requireRole("Patient"),
    async (req, res, next) => {
        try {
            const previewMode = process.env.NODE_ENV !== "production" && req.query.preview === "1";
            const sampleConsultations = [
                {
                    id: "demo-1",
                    started_at: "2026-10-15T13:00:00.000Z",
                    date_label: "15 oct 2026",
                    time_label: "08:00 a. m. - 08:30 a. m.",
                    specialty_label: "Medicina General",
                    doctor_label: "Dra. Laura Vélez",
                    symptoms: "Dolor abdominal leve y malestar general.",
                    clinical_notes:
                        "Paciente en buen estado general. Se recomienda seguimiento y cambios en la alimentación.",
                    vital_signs: {
                        blood_pressure: "120/80 mmHg",
                        heart_rate: "72 lpm",
                        temperature: "36.5 °C",
                        weight: "68 kg",
                        height: "1.70 m",
                        bmi: "23.5",
                    },
                    diagnoses: [{ diagnosis: "Gastritis leve", notes: "Control en tres meses." }],
                    prescriptions: [
                        {
                            items: [
                                {
                                    medication_name: "Omeprazol",
                                    dosage: "20 mg",
                                    frequency: "Una vez al día",
                                    duration: "14 días",
                                    instructions: "Tomar antes del desayuno.",
                                },
                            ],
                        },
                    ],
                },
                {
                    id: "demo-2",
                    started_at: "2026-09-12T14:00:00.000Z",
                    date_label: "12 sep 2026",
                    time_label: "09:00 a. m. - 09:30 a. m.",
                    specialty_label: "Odontología",
                    doctor_label: "Dr. Andrés Torres",
                    symptoms: "Sensibilidad dental al frío.",
                    clinical_notes:
                        "Se realiza valoración odontológica y se indica higiene oral diaria.",
                    vital_signs: {},
                    diagnoses: [{ diagnosis: "Hipersensibilidad dental", notes: "" }],
                    prescriptions: [
                        {
                            items: [
                                {
                                    medication_name: "Flúor tópico",
                                    dosage: "Aplicación local",
                                    frequency: "Una vez",
                                    duration: "Según valoración",
                                    instructions: "Uso profesional en consulta.",
                                },
                            ],
                        },
                    ],
                },
                {
                    id: "demo-3",
                    started_at: "2026-08-18T15:00:00.000Z",
                    date_label: "18 ago 2026",
                    time_label: "10:00 a. m. - 10:30 a. m.",
                    specialty_label: "Cardiología",
                    doctor_label: "Dra. Camila Rojas",
                    symptoms: "Control preventivo.",
                    clinical_notes: "Signos vitales estables. Continuar hábitos saludables.",
                    vital_signs: { blood_pressure: "118/78 mmHg", heart_rate: "70 lpm" },
                    diagnoses: [
                        { diagnosis: "Control cardiovascular", notes: "Sin hallazgos de alarma." },
                    ],
                    prescriptions: [],
                },
                {
                    id: "demo-4",
                    started_at: "2026-07-10T16:00:00.000Z",
                    date_label: "10 jul 2026",
                    time_label: "11:00 a. m. - 11:30 a. m.",
                    specialty_label: "Neumología",
                    doctor_label: "Dr. Felipe Díaz",
                    symptoms: "Tos ocasional sin fiebre.",
                    clinical_notes: "Evaluación respiratoria sin signos de dificultad.",
                    vital_signs: { temperature: "36.7 °C", oxygen_saturation: "98 %" },
                    diagnoses: [],
                    prescriptions: [
                        {
                            items: [
                                {
                                    medication_name: "Solución salina",
                                    dosage: "0.9 %",
                                    frequency: "Según necesidad",
                                    duration: "7 días",
                                    instructions: "Usar según indicación médica.",
                                },
                            ],
                        },
                    ],
                },
                {
                    id: "demo-5",
                    started_at: "2026-06-05T13:00:00.000Z",
                    date_label: "05 jun 2026",
                    time_label: "08:00 a. m. - 08:30 a. m.",
                    specialty_label: "Medicina General",
                    doctor_label: "Dra. Laura Vélez",
                    symptoms: "Consulta de control general.",
                    clinical_notes: "Se revisan antecedentes y se mantiene el plan de cuidado.",
                    vital_signs: {},
                    diagnoses: [],
                    prescriptions: [
                        {
                            items: [
                                {
                                    medication_name: "Vitamina D",
                                    dosage: "1000 UI",
                                    frequency: "Una vez al día",
                                    duration: "30 días",
                                    instructions: "Tomar con alimentos.",
                                },
                            ],
                        },
                    ],
                },
            ];
            const history = previewMode
                ? {
                      consultations: sampleConsultations.map((consultation) => ({
                          id: consultation.id,
                          date_label: consultation.date_label,
                          time_label: consultation.time_label,
                          specialty_label: consultation.specialty_label,
                          doctor_label: consultation.doctor_label,
                          doctor_photo_url: null,
                          diagnosis_count: consultation.diagnoses.length,
                          treatment_count: consultation.prescriptions.reduce(
                              (count, prescription) => count + (prescription.items?.length || 0),
                              0,
                          ),
                      })),
                      totals: {
                          consultations: sampleConsultations.length,
                          diagnoses: sampleConsultations.reduce(
                              (count, consultation) => count + consultation.diagnoses.length,
                              0,
                          ),
                          treatments: sampleConsultations.reduce(
                              (count, consultation) =>
                                  count +
                                  consultation.prescriptions.reduce(
                                      (itemCount, prescription) =>
                                          itemCount + (prescription.items?.length || 0),
                                      0,
                                  ),
                              0,
                          ),
                      },
                      pagination: {
                          page: 1,
                          pageSize: 10,
                          total: sampleConsultations.length,
                          totalPages: 1,
                          firstResult: 1,
                          lastResult: sampleConsultations.length,
                      },
                  }
                : await getPatientClinicalHistory(req.auth.userId, req.query);

            return res.render("patient/clinical-history", {
                pageTitle: "Historial clínico | SaludVital",
                activeNav: "clinical-history",
                welcomeMessage: "Aquí puedes consultar el registro de tus atenciones médicas.",
                ...(await getPatientHeader(req.auth.userId)),
                consultations: history.consultations,
                previewConsultations: previewMode ? sampleConsultations : [],
                totals: history.totals,
                pagination: history.pagination,
                previewMode,
                previewAvailable: process.env.NODE_ENV !== "production",
            });
        } catch (error) {
            return next(error);
        }
    },
);

patientRoutes.get(
    "/patient/profile",
    authenticateToken,
    requireRole("Patient"),
    async (req, res, next) => {
        try {
            const profile = await getPatientProfile(req.auth.userId);
            const departments = getDepartments();
            const currentDepartment = departments.find(
                (department) => department.name === profile.patient.department,
            );
            return res.render("patient/profile", {
                pageTitle: "Mi perfil | SaludVital",
                activeNav: "profile",
                welcomeMessage:
                    "Aquí puedes gestionar tu perfil y mantener tu información actualizada.",
                patientName: `${profile.patient.first_name} ${profile.patient.last_name}`,
                patientPhotoUrl: profile.patient.profile_photo_url,
                ...(await getPatientHeader(req.auth.userId)),
                ...profile,
                departments,
                currentDepartmentCode: currentDepartment?.code || "",
                municipalities: currentDepartment ? getMunicipalities(currentDepartment.code) : [],
            });
        } catch (error) {
            return next(error);
        }
    },
);

export default patientRoutes;
