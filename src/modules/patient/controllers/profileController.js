import { updatePatientProfile } from "../services/profileService.js";
import {
    requestPatientPhoneVerification,
    verifyPatientPhone,
} from "../services/patientPhoneVerificationService.js";
import {
    deactivatePatientAccount,
    deletePatientProfilePhoto,
    updatePatientProfilePhoto,
} from "../services/profileMediaService.js";

export async function savePatientProfile(req, res, next) {
    try {
        const result = await updatePatientProfile(req.auth.userId, req.body);
        return res.status(200).json({
            success: true,
            message: result.emailChanged
                ? "Tu perfil se actualizó. Tu correo actual sigue activo; revisa el nuevo correo para confirmar el cambio."
                : result.phoneChanged
                  ? "Tu perfil se actualizó. Verifica el nuevo celular para usarlo como canal de seguridad."
                  : "Tu perfil se actualizó correctamente.",
            data: result,
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        return next(error);
    }
}

export async function requestPatientPhoneVerificationCode(req, res, next) {
    try {
        const result = await requestPatientPhoneVerification(req.auth.userId);
        return res.status(result.alreadyVerified ? 200 : 202).json({
            success: true,
            alreadyVerified: result.alreadyVerified,
            message: result.alreadyVerified
                ? "Tu celular ya está verificado."
                : "Solicitamos el código por SMS. Puede tardar unos minutos en llegar.",
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        return next(error);
    }
}

export async function verifyPatientPhoneCode(req, res, next) {
    try {
        await verifyPatientPhone(req.auth.userId, req.body?.code);
        return res.status(200).json({
            success: true,
            message: "Tu celular quedó verificado y ya se puede usar para proteger tu cuenta.",
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        return next(error);
    }
}

export async function savePatientProfilePhoto(req, res, next) {
    try {
        const photoUrl = await updatePatientProfilePhoto(req.auth.userId, req.body?.photo);
        return res.status(200).json({ success: true, photoUrl });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        return next(error);
    }
}

export async function removePatientProfilePhoto(req, res, next) {
    try {
        await deletePatientProfilePhoto(req.auth.userId);
        return res.status(200).json({
            success: true,
            message: "Tu foto de perfil se eliminó correctamente.",
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        return next(error);
    }
}

export async function deletePatientAccount(req, res, next) {
    try {
        await deactivatePatientAccount(req.auth.userId, req.body?.password);
        res.clearCookie("token", {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax",
            path: "/",
        });
        return res.status(200).json({
            success: true,
            message: "Tu cuenta fue desactivada y ya no podrás iniciar sesión.",
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        return next(error);
    }
}
