import UserAvatar from "./UserAvatar";

export default function AuthorAvatar({ name, avatar, deleted = false }) {
    return (
        <UserAvatar
            name={name || "Membre"}
            avatar={deleted ? null : avatar}
            size="lg"
            color={deleted ? "bg-gray-300" : "bg-gold"}
        />
    );
}
